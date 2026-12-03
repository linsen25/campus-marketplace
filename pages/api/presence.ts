import type { NextApiRequest, NextApiResponse } from 'next'
import { ListingApiError } from '@/lib/listing-validation'
import { configuredUuProjectRef } from '@/lib/marketplace-test-environment'
import { requireMarketplaceUser, requireSameOriginWrite } from '@/lib/server/marketplace-auth'
import { createMarketplaceClient } from '@/lib/supabase/server'

export const config = { api: { bodyParser: { sizeLimit: '1kb' } } }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0')
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed.' }) }
  try {
    if (!configuredUuProjectRef()) throw new ListingApiError('Presence service unavailable.', 503)
    requireSameOriginWrite(req)
    if (Object.keys(req.query).length || !req.body || typeof req.body !== 'object' || Array.isArray(req.body) || Object.keys(req.body).length) throw new ListingApiError('Invalid presence request.')
    const client = createMarketplaceClient({ req, res })
    await requireMarketplaceUser(client)
    const result = await client.rpc('marketplace_presence_heartbeat')
    if (result.error || result.data !== true) throw new ListingApiError('Presence service unavailable.', result.error?.code === '42501' ? 403 : 503)
    return res.status(200).json({ ok: true })
  } catch (error) {
    return res.status(error instanceof ListingApiError ? error.status : 500).json({ error: error instanceof ListingApiError ? error.message : 'Presence service unavailable.' })
  }
}
