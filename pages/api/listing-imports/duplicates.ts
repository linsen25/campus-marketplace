import type { NextApiRequest, NextApiResponse } from 'next'

import { ListingApiError } from '@/lib/listing-validation'
import { requireSameOriginWrite } from '@/lib/server/marketplace-auth'
import { findShopImportDuplicates } from '@/lib/server/listing-import-batches'

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST')
    return res.status(405).json({ error: 'Method not allowed.' })
  try {
    requireSameOriginWrite(req)
    const body = req.body as { rows?: unknown }
    if (!body || Object.keys(body).sort().join(',') !== 'rows')
      throw new ListingApiError('Provide only import rows.')
    return res
      .status(200)
      .json(await findShopImportDuplicates(body.rows, { req, res }))
  } catch (error) {
    if (error instanceof ListingApiError)
      return res.status(error.status).json({ error: error.message })
    return res
      .status(500)
      .json({ error: 'Unable to check Shop import duplicates.' })
  }
}
