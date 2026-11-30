import type { NextApiRequest, NextApiResponse } from 'next'

import { ListingApiError } from '@/lib/listing-validation'
import { requireSameOriginWrite } from '@/lib/server/marketplace-auth'
import { createShopProfileRepository } from '@/lib/server/shop-profile-repository'

export const config = { api: { bodyParser: { sizeLimit: '4kb' } } }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed.' }) }
  try {
    if (Object.keys(req.query).length) throw new ListingApiError('Not found.', 404)
    requireSameOriginWrite(req)
    const body = req.body as { actionId?: unknown; shop?: unknown }
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 2 || typeof body.actionId !== 'string')
      throw new ListingApiError('Provide a valid Shop setup request.')
    const shop = await createShopProfileRepository({ req, res }).provisionInitialPaidShop(body.shop, body.actionId)
    return res.status(201).json(shop)
  } catch (error) {
    return res.status(error instanceof ListingApiError ? error.status : 500).json({ error: error instanceof ListingApiError ? error.message : 'Shop setup unavailable. Please retry.' })
  }
}
