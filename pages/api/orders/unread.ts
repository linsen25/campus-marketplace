import type { NextApiRequest, NextApiResponse } from 'next'

import { ListingApiError } from '@/lib/listing-validation'
import { requireSameOriginWrite } from '@/lib/server/marketplace-auth'
import { createOrderWorkspaceUnreadService } from '@/lib/server/order-workspace-unread-service'

export const config = { api: { bodyParser: { sizeLimit: '4kb' } } }

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (req.method !== 'GET' && req.method !== 'POST')
    return res.status(405).json({ error: 'Method not allowed.' })
  try {
    const service = createOrderWorkspaceUnreadService({ req, res })
    if (req.method === 'GET') {
      if (Object.keys(req.query).length)
        throw new ListingApiError('Invalid request.')
      return res.status(200).json({ counts: await service.unread() })
    }
    requireSameOriginWrite(req)
    if (
      !req.body ||
      typeof req.body !== 'object' ||
      Array.isArray(req.body) ||
      Object.keys(req.body).length !== 1
    )
      throw new ListingApiError('Invalid request.')
    return res.status(200).json({
      counts: await service.markRead(req.body.workspace),
    })
  } catch (error) {
    return res
      .status(error instanceof ListingApiError ? error.status : 500)
      .json({
        error:
          error instanceof ListingApiError
            ? error.message
            : 'Unable to load Order updates.',
      })
  }
}
