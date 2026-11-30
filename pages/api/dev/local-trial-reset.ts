import type { NextApiRequest, NextApiResponse } from 'next'

import { ListingApiError } from '@/lib/listing-validation'
import {
  requireMarketplaceUser,
  requireSameOriginWrite,
} from '@/lib/server/marketplace-auth'
import {
  canUseLocalTrialReset,
  resetLocalTrialMembership,
} from '@/lib/server/local-trial-reset'
import { createShopMembershipRepository } from '@/lib/server/shop-membership-repository'
import { createMarketplaceClient } from '@/lib/supabase/server'

export const config = { api: { bodyParser: { sizeLimit: '1kb' } } }

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (!canUseLocalTrialReset())
    return res.status(404).json({ error: 'Not found.' })
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed.' })
  }
  try {
    if (Object.keys(req.query).length || (req.body && Object.keys(req.body).length))
      throw new ListingApiError('Local Trial reset does not accept input.')
    requireSameOriginWrite(req)
    const user = await requireMarketplaceUser(
      createMarketplaceClient({ req, res })
    )
    await resetLocalTrialMembership(user)
    return res
      .status(200)
      .json(
        await createShopMembershipRepository({ req, res }).getOwnMembership()
      )
  } catch (error) {
    return res.status(error instanceof ListingApiError ? error.status : 503).json({
      error:
        error instanceof ListingApiError
          ? error.message
          : 'Local Trial reset is unavailable. Recreate the local test stack.',
    })
  }
}
