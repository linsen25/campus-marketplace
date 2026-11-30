import type { NextApiRequest, NextApiResponse } from 'next'

import { ListingApiError } from '@/lib/listing-validation'
import { requireSameOriginWrite } from '@/lib/server/marketplace-auth'
import { cancelShopBillingAutoRenew } from '@/lib/server/shop-billing-cancel'

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed.' })
  }
  try {
    if (Object.keys(req.query).length || Object.keys(req.body || {}).length)
      throw new ListingApiError('Invalid cancellation request.')
    requireSameOriginWrite(req)
    return res.status(200).json(await cancelShopBillingAutoRenew({ req, res }))
  } catch (error) {
    return res
      .status(error instanceof ListingApiError ? error.status : 503)
      .json({
        error:
          error instanceof ListingApiError
            ? error.message
            : 'Shop Billing cancellation is unavailable.',
      })
  }
}
