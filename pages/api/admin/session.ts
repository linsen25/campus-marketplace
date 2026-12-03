import type { NextApiRequest, NextApiResponse } from 'next'
import { ListingApiError } from '@/lib/listing-validation'
import { createAdminClient } from '@/lib/supabase/server'
import { adminLoginEmail, requireSameOriginWrite, verifyAdminAccess } from '@/lib/server/admin-auth'

export const config = { api: { bodyParser: { sizeLimit: '4kb' } } }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control','private, no-store, max-age=0')
  res.setHeader('X-Robots-Tag','noindex, nofollow')
  if (req.method !== 'GET' && req.method !== 'POST' && req.method !== 'DELETE') {
    res.setHeader('Allow','GET, POST, DELETE')
    return res.status(405).json({error:'Method not allowed.'})
  }
  try {
    if (req.method !== 'GET') requireSameOriginWrite(req)
    const client = createAdminClient({req,res})
    if (req.method === 'DELETE') {
      const { error } = await client.auth.signOut({scope:'local'})
      if (error && error.status !== 401 && error.code !== 'session_not_found') throw new ListingApiError('Unable to sign out. Please retry.',503)
      return res.status(200).json({signedOut:true})
    }
    if (req.method === 'GET') return res.status(200).json(await verifyAdminAccess(client))
    const body: unknown = req.body
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(k=>!['username','password'].includes(k))) throw new ListingApiError('Invalid sign-in request.')
    const { username, password } = body as Record<string,unknown>
    const email = adminLoginEmail(username)
    if (!email || typeof password !== 'string' || !password || password.length > 256) throw new ListingApiError('Enter your administrator username and password.')
    const { error } = await client.auth.signInWithPassword({email,password})
    if (error) throw new ListingApiError(error.status === 429 ? 'Too many attempts. Please try again later.' : error.status && error.status >= 500 ? 'Admin authentication unavailable. Please retry.' : 'Incorrect administrator username or password.', error.status === 429 ? 429 : error.status && error.status >= 500 ? 503 : 401)
    try { return res.status(200).json(await verifyAdminAccess(client)) }
    catch (cause) {
      const {error: logoutError} = await client.auth.signOut({scope:'local'})
      if (logoutError) throw new ListingApiError('Unable to complete administrator sign-in. Please retry.',503)
      throw cause
    }
  } catch (error) {
    return res.status(error instanceof ListingApiError ? error.status : 503).json({error:error instanceof ListingApiError ? error.message : 'Admin authentication unavailable. Please retry.'})
  }
}
