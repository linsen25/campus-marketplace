import type { IncomingMessage, ServerResponse } from 'http'

import {
  createServerClient,
  parseCookieHeader,
  serializeCookieHeader,
} from '@supabase/ssr'

import { ListingApiError } from '@/lib/listing-validation'
import { configuredUuProjectRef } from '@/lib/marketplace-test-environment'

export type MarketplaceContext = { req: IncomingMessage; res: ServerResponse }

const adminCookieName = 'uu-admin-auth-v1'
const isAdminCookie = (name: string) => name === adminCookieName || /^uu-admin-auth-v1\.\d+$/.test(name) || name === `${adminCookieName}-code-verifier`

function createSessionClient(
  { req, res }: MarketplaceContext,
  requestFetch: typeof fetch | undefined,
  admin: boolean
) {
  if (admin && !configuredUuProjectRef())
    throw new ListingApiError('UU admin configuration is unavailable.', 503)
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !key)
    throw new ListingApiError(
      'Marketplace setup is incomplete. Configure Supabase using docs/supabase-setup.md.',
      503
    )
  const cookies = new Map(
    parseCookieHeader(req.headers.cookie || '').filter(({ name }) => admin === isAdminCookie(name)).map(({ name, value }) => [
      name,
      value,
    ])
  )
  res.setHeader('Cache-Control', 'private, no-store, max-age=0')
  return createServerClient(url, key, {
    ...(requestFetch ? { global: { fetch: requestFetch } } : {}),
    cookieOptions: {
      ...(admin ? { name: adminCookieName } : {}),
      httpOnly: true,
      sameSite: 'lax',
      secure:
        process.env.NODE_ENV === 'production' &&
        !/^(localhost|127\.0\.0\.1)(:|$)/.test(req.headers.host || ''),
      path: '/',
    },
    cookies: {
      getAll: () => Array.from(cookies, ([name, value]) => ({ name, value })),
      setAll: (updates, cacheHeaders) => {
        Object.entries(cacheHeaders).forEach(([name, value]) =>
          res.setHeader(name, value)
        )
        const previous = res.getHeader('Set-Cookie') || []
        const headers = Array.isArray(previous)
          ? previous.map(String)
          : [String(previous)]
        for (const { name, value, options } of updates) {
          if (admin !== isAdminCookie(name)) throw new ListingApiError('Invalid session cookie scope.', 503)
          cookies.set(name, value)
          headers.push(
            serializeCookieHeader(name, value, {
              ...options,
              httpOnly: true,
              sameSite: 'lax',
              path: '/',
            })
          )
        }
        res.setHeader('Set-Cookie', headers)
      },
    },
  })
}

export function createMarketplaceClient(context: MarketplaceContext, requestFetch?: typeof fetch) {
  return createSessionClient(context, requestFetch, false)
}

export function createAdminClient(context: MarketplaceContext, requestFetch?: typeof fetch) {
  return createSessionClient(context, requestFetch, true)
}

export type MarketplaceClient = ReturnType<typeof createMarketplaceClient>
