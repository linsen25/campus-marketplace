import type { NextApiRequest, NextApiResponse } from 'next'
import { createMarketplaceClient } from '@/lib/supabase/server'
import { requireMarketplaceUser, requireSameOriginWrite } from '@/lib/server/marketplace-auth'
import { ListingApiError } from '@/lib/listing-validation'
import { defaultResalePreferences, validateResalePreferences } from '@/lib/resale-listing-preferences'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (req.method !== 'GET' && req.method !== 'PUT') {
    res.setHeader('Allow', 'GET, PUT')
    return res.status(405).json({ error: 'Method not allowed.' })
  }
  try {
    if (req.method === 'PUT') requireSameOriginWrite(req)
    const client = createMarketplaceClient({ req, res })
    const user = await requireMarketplaceUser(client)
    if (req.query.owner !== user.id) throw new ListingApiError('Your account changed. Reopen the page and retry.', 403)
    if (req.method === 'GET') {
      const { data, error } = await client.from('resale_listing_preferences').select('preferences').eq('user_id', user.id).maybeSingle()
      if (error) throw new ListingApiError('Unable to load your resale preferences. Please retry.', 503)
      return res.status(200).json(data ? validateResalePreferences(data.preferences) : defaultResalePreferences)
    }
    let preferences
    try { preferences = validateResalePreferences(req.body) }
    catch (error) { throw new ListingApiError(error instanceof Error ? error.message : 'Invalid preferences.') }
    const { data, error } = await client.from('resale_listing_preferences').upsert({ user_id: user.id, preferences }, { onConflict: 'user_id' }).select('preferences').single()
    if (error || !data) throw new ListingApiError('Unable to save resale preferences. Please retry.', 503)
    return res.status(200).json(validateResalePreferences(data.preferences))
  } catch (error) {
    return res.status(error instanceof ListingApiError ? error.status : 500).json({ error: error instanceof ListingApiError ? error.message : 'Unable to complete resale preferences request.' })
  }
}
