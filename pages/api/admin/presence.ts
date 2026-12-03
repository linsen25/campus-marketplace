import type { NextApiRequest, NextApiResponse } from 'next'
import { ListingApiError } from '@/lib/listing-validation'
import { requireAdminUser } from '@/lib/server/admin-auth'
import { createAdminClient } from '@/lib/supabase/server'
import { validPresenceSummary } from '@/lib/marketplace-presence'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0')
  res.setHeader('X-Robots-Tag', 'noindex, nofollow')
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ error: 'Method not allowed.' }) }
  try {
    if (Object.keys(req.query).length) throw new ListingApiError('Invalid presence query.')
    const client = createAdminClient({ req, res })
    const user = await requireAdminUser(client)
    const result = await client.rpc('marketplace_admin_presence')
    if (result.error) throw new ListingApiError('Presence summary unavailable.', result.error.code === '42501' ? 403 : 503)
    if (!validPresenceSummary(result.data, user.id)) throw new ListingApiError('Invalid presence summary.', 503)
    return res.status(200).json(result.data)
  } catch (error) {
    return res.status(error instanceof ListingApiError ? error.status : 500).json({ error: error instanceof ListingApiError ? error.message : 'Presence summary unavailable.' })
  }
}
