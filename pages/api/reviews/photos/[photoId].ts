import type { NextApiRequest, NextApiResponse } from 'next'
import { requireMarketplaceUser } from '@/lib/server/marketplace-auth'
import { createMarketplaceClient } from '@/lib/supabase/server'
import { ListingApiError } from '@/lib/listing-validation'
import { avatarRepository } from '@/lib/server/profile-avatar-repository'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const objectPath = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[1-6]\.webp$/i

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'Method not allowed.' })
  }
  const { photoId, reviewId } = req.query
  if (typeof photoId !== 'string' || !uuid.test(photoId) || typeof reviewId !== 'string' || !uuid.test(reviewId))
    return res.status(400).json({ error: 'Invalid review photo.' })
  try {
    const client = createMarketplaceClient({ req, res })
    await requireMarketplaceUser(client)
    const repository = avatarRepository()
    const lookup = await repository.client.rpc('marketplace_get_review_photo_path', { p_review_id: reviewId, p_photo_id: photoId })
    if (lookup.error) return res.status(503).json({ error: 'Review photo unavailable.' })
    if (typeof lookup.data !== 'string' || !objectPath.test(lookup.data))
      return res.status(404).json({ error: 'Review photo not found.' })
    const file = await repository.client.storage.from('review-photos').download(lookup.data)
    if (file.error || !file.data) return res.status(503).json({ error: 'Review photo unavailable.' })
    const bytes = Buffer.from(await file.data.arrayBuffer())
    if (bytes.length < 12 || bytes.length > 3 * 1024 * 1024 || bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP')
      return res.status(503).json({ error: 'Review photo unavailable.' })
    res.setHeader('Content-Type', 'image/webp')
    return res.status(200).send(bytes)
  } catch (error) {
    if (error instanceof ListingApiError && [401, 403].includes(error.status))
      return res.status(error.status).end()
    return res.status(503).json({ error: 'Review photo unavailable.' })
  }
}
