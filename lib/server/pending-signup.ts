// Server-only. The pending capability is never returned in JSON.
import { randomBytes } from 'crypto'

import { parseCookieHeader, serializeCookieHeader } from '@supabase/ssr'
import { createClient } from '@supabase/supabase-js'
import type { NextApiRequest, NextApiResponse } from 'next'

import { pendingSignupUnavailableMessage } from '@/lib/auth-pending'
import { ListingApiError } from '@/lib/listing-validation'
import { requireMessagesEnvironment } from '@/lib/server/messages-environment'
import { requireUuServerSecret } from '@/lib/server/supabase-secret'

const cookieName = 'marketplace-pending-signup'
export const newSignupTicket = () => randomBytes(32).toString('hex')

export function pendingSignupTicket(req: NextApiRequest) {
  const ticket = parseCookieHeader(req.headers.cookie || '').find(
    ({ name }) => name === cookieName
  )?.value
  return ticket && /^[0-9a-f]{64}$/.test(ticket) ? ticket : null
}

// Read-only recovery proof. This staging-first RPC is deliberately unavailable
// on production until a separately authorized production rollout.
export async function isPendingSignupResumable(req: NextApiRequest) {
  const ticket = parseCookieHeader(req.headers.cookie || '').find(
    ({ name }) => name === cookieName
  )?.value
  if (!ticket || !/^[0-9a-f]{64}$/.test(ticket)) return false
  try {
    if (requireMessagesEnvironment() !== 'uqhyjpjiznpgomuizfqe') return false
    const secret = requireUuServerSecret()
    const admin = createClient(secret.url, secret.key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    })
    const { data, error } = await admin.rpc(
      'marketplace_pending_signup_resumable',
      {
        p_ticket: ticket,
      }
    )
    return !error && data === true
  } catch {
    return false
  }
}

export function setSignupTicket(
  req: NextApiRequest,
  res: NextApiResponse,
  ticket: string
) {
  const previous = res.getHeader('Set-Cookie') || []
  res.setHeader('Set-Cookie', [
    ...(Array.isArray(previous) ? previous.map(String) : [String(previous)]),
    serializeCookieHeader(cookieName, ticket, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/api/auth',
      maxAge: ticket ? 86400 : 0,
      secure:
        process.env.NODE_ENV === 'production' &&
        !/^(localhost|127\.0\.0\.1)(:|$)/.test(req.headers.host || ''),
    }),
  ])
}

export async function correctPendingUsername(
  req: NextApiRequest,
  email: string,
  username: string
) {
  const ticket = pendingSignupTicket(req)
  if (!ticket)
    throw new ListingApiError(pendingSignupUnavailableMessage, 403)
  const ref = requireMessagesEnvironment()
  let secret: ReturnType<typeof requireUuServerSecret>
  try {
    secret = requireUuServerSecret()
  } catch {
    throw new ListingApiError('Signup editing is temporarily unavailable.', 503)
  }
  if (secret.ref !== ref)
    throw new ListingApiError('Signup editing is temporarily unavailable.', 503)
  const admin = createClient(secret.url, secret.key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  })
  const { error } = await admin.rpc('marketplace_correct_pending_username', {
    p_ticket: ticket,
    p_email: email,
    p_username: username,
  })
  if (error) {
    if (error.code === '42501')
      throw new ListingApiError(pendingSignupUnavailableMessage, 403)
    let message =
      'Pending signup editing is unavailable. Use the original details or resume verification.'
    if (error.code === '23505') message = 'That username is already taken.'
    if (error.code === '23514')
      message = 'Choose a valid, non-reserved username.'
    throw new ListingApiError(message, error.code === '23505' ? 409 : 400)
  }
}

/** Service-only lookup used to bind a text receipt to the existing pending
 * Auth identity before its protected profile row is changed. */
export async function pendingSignupOwner(
  req: NextApiRequest,
  email: string
) {
  const ticket = pendingSignupTicket(req)
  if (!ticket)
    throw new ListingApiError(pendingSignupUnavailableMessage, 403)
  const ref = requireMessagesEnvironment()
  let secret: ReturnType<typeof requireUuServerSecret>
  try {
    secret = requireUuServerSecret()
  } catch {
    throw new ListingApiError('Signup editing is temporarily unavailable.', 503)
  }
  if (secret.ref !== ref)
    throw new ListingApiError('Signup editing is temporarily unavailable.', 503)
  const admin = createClient(secret.url, secret.key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  const { data, error } = await admin.rpc(
    'marketplace_pending_signup_content_safety_owner',
    { p_ticket: ticket, p_email: email }
  )
  if (error || typeof data !== 'string' || !/^[0-9a-f-]{36}$/i.test(data))
    throw new ListingApiError(pendingSignupUnavailableMessage, 403)
  return { ownerId: data, ticket }
}
