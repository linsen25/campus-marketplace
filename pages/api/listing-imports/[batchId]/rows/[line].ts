import type { NextApiRequest, NextApiResponse } from 'next'

import { ListingApiError } from '@/lib/listing-validation'
import {
  completeListingImportRow,
  executeListingImportRow,
} from '@/lib/server/listing-import-batches'
import { requireSameOriginWrite } from '@/lib/server/marketplace-auth'

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed.' })
  }
  try {
    requireSameOriginWrite(req)
    const { batchId, line } = req.query
    if (
      typeof batchId !== 'string' ||
      typeof line !== 'string' ||
      !/^\d+$/.test(line)
    )
      throw new ListingApiError('Invalid listing import row.')
    const result =
      req.body?.complete === true
        ? await completeListingImportRow(
            batchId,
            Number(line),
            req.body.listingId,
            { req, res }
          )
        : await executeListingImportRow(batchId, Number(line), { req, res })
    return res.status(200).json(result)
  } catch (error) {
    return res
      .status(error instanceof ListingApiError ? error.status : 503)
      .json({
        error:
          error instanceof ListingApiError
            ? error.message
            : 'Unable to create the import listing.',
      })
  }
}
