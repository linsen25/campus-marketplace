import type { NextApiRequest, NextApiResponse } from 'next'
import { requireMarketplaceUser } from '@/lib/server/marketplace-auth'
import { createMarketplaceClient } from '@/lib/supabase/server'
import { ListingApiError } from '@/lib/listing-validation'

import { publicSellerIdentifierPattern } from '@/lib/public-seller'
import { getPublicSeller } from '@/lib/server/public-seller'
import { getPublicShop } from '@/lib/server/public-shop'

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (req.method !== 'GET') return res.status(405).end()
  const { id, kind } = req.query
  if (
    Object.keys(req.query).some((key) => key !== 'id' && key !== 'kind') ||
    typeof id !== 'string' ||
    (kind !== undefined && kind !== 'shop') ||
    !publicSellerIdentifierPattern.test(id)
  )
    return res.status(404).end()
  try {
    const client = createMarketplaceClient({ req, res })
    await requireMarketplaceUser(client)
    const seller = await getPublicSeller(client, id.toLowerCase())
    if (!seller || seller.identifier !== id.toLowerCase())
      return res.status(404).end()
    // A completed Shop Listing is no longer `available`, so it cannot be used
    // to recover the Shop identity. Resolve the public Shop through its owner
    // instead, then hand the client the established, controlled Logo proxy URL.
    // This never returns a private Storage path or grants any Storage access.
    let shopLogoUrl: string | null = null
    if (kind === 'shop') {
      try {
        const publicShop = await getPublicShop(client, seller.username, {
          page: 1,
          pageSize: 1,
        })
        if (
          publicShop.state === 'available' &&
          publicShop.shop.sellerProfileId === seller.identifier
        )
          shopLogoUrl = `/api/shop/logo-image/${encodeURIComponent(
            publicShop.shop.username
          )}`
      } catch {
        // The avatar projection remains usable when the optional public Shop
        // projection is temporarily unavailable.
      }
    }
    return res.status(200).json({
      sellerId: seller.identifier,
      avatarUrl: seller.avatarUrl,
      shopLogoUrl,
    })
  } catch (error) {
    if (error instanceof ListingApiError && [401, 403].includes(error.status))
      return res.status(error.status).end()
    return res.status(503).end()
  }
}
