import type { NextApiRequest, NextApiResponse } from 'next'

import { ListingApiError } from '@/lib/listing-validation'
import { requireMarketplaceUser, requireSameOriginWrite } from '@/lib/server/marketplace-auth'
import { saveShopLogo } from '@/lib/server/shop-logo-service'
import { createMarketplaceClient } from '@/lib/supabase/server'

export const config = { api: { bodyParser: false } }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' })
  try {
    requireSameOriginWrite(req)
    const user = await requireMarketplaceUser(createMarketplaceClient({ req, res }))
    const action = req.headers['x-shop-logo-action']
    const expected = req.headers['x-shop-logo-version']
    if (Object.keys(req.query).length || typeof action !== 'string' || typeof expected !== 'string')
      throw new ListingApiError('Invalid Shop Logo request.', 400)
    const path = await saveShopLogo(user.id, action.toLowerCase(), expected === 'none' ? null : expected.toLowerCase(), req)
    return res.status(200).json({ path })
  } catch (error) {
    return res.status(error instanceof ListingApiError ? error.status : 503).json({ error: error instanceof ListingApiError ? error.message : 'Unable to save Shop Logo. Please retry.' })
  }
}
