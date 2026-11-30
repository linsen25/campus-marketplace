import type { NextApiRequest, NextApiResponse } from 'next'

import { cleanupReviewPhotoUploads } from '@/lib/server/review-photo-lifecycle'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed.' })
  }
  const secret = process.env.UU_REVIEW_PHOTO_CLEANUP_SECRET
  if (!secret || req.headers.authorization !== `Bearer ${secret}`)
    return res.status(401).json({ error: 'Unauthorized.' })
  const result = await cleanupReviewPhotoUploads()
  return res.status(200).json(result)
}
