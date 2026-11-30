import type { NextApiRequest, NextApiResponse } from 'next'

import { ListingApiError } from '@/lib/listing-validation'
import {
  createListingImportBatch,
  getListingImportBatch,
} from '@/lib/server/listing-import-batches'
import { requireSameOriginWrite } from '@/lib/server/marketplace-auth'

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  res.setHeader('Cache-Control', 'no-store')
  if (!req.method || !['GET', 'POST'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST')
    return res.status(405).json({ error: 'Method not allowed.' })
  }
  try {
    const context = { req, res }
    if (req.method === 'POST') {
      requireSameOriginWrite(req)
      return res
        .status(201)
        .json(await createListingImportBatch(req.body, context))
    }
    const batchId = req.query.batchId
    if (typeof batchId !== 'string')
      throw new ListingApiError('Provide one listing import batch ID.')
    return res.status(200).json(await getListingImportBatch(batchId, context))
  } catch (error) {
    if (error instanceof ListingApiError)
      return res.status(error.status).json({ error: error.message })
    return res
      .status(500)
      .json({ error: 'Unable to complete the listing import request.' })
  }
}

export const config = { api: { bodyParser: { sizeLimit: '1mb' } } }
