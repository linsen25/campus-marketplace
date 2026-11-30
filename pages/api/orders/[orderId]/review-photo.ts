import { createHash } from 'crypto'
import type { NextApiRequest, NextApiResponse } from 'next'

import { ListingApiError } from '@/lib/listing-validation'
import { requireMarketplaceUser, requireSameOriginWrite } from '@/lib/server/marketplace-auth'
import { avatarRepository } from '@/lib/server/profile-avatar-repository'
import { readAvatar } from '@/lib/server/profile-avatar-service'
import { createMarketplaceClient } from '@/lib/supabase/server'

export const config = { api: { bodyParser: false } }
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (req.method !== 'POST' && req.method !== 'DELETE') {
    res.setHeader('Allow', 'POST, DELETE')
    return res.status(405).json({ error: 'Method not allowed.' })
  }
  try {
    requireSameOriginWrite(req)
    if (process.env.UU_REVIEW_PHOTOS_ENABLED !== '1')
      throw new ListingApiError('Review photo submission is not enabled.', 503)
    const { orderId, subjectType, actionId, slot } = req.query
    if (typeof orderId !== 'string' || !uuid.test(orderId) ||
        typeof actionId !== 'string' || !uuid.test(actionId))
      throw new ListingApiError('Invalid review photo request.', 400)
    const client = createMarketplaceClient({ req, res })
    const user = await requireMarketplaceUser(client)
    if (req.method === 'DELETE') {
      const cancelled = await client.rpc('marketplace_cancel_review_photo_upload', {
        p_order_id: orderId,
        p_action_id: actionId,
      })
      if (cancelled.error) {
        const status = cancelled.error.code === '42501' ? 403 : cancelled.error.code === '23505' ? 409 : 503
        throw new ListingApiError('Review photo cancellation failed. Please retry.', status)
      }
      return res.status(200).json(cancelled.data)
    }
    if ((subjectType !== 'resale_product' && subjectType !== 'shop_product') ||
        typeof slot !== 'string' || !/^[1-6]$/.test(slot))
      throw new ListingApiError('Invalid review photo request.', 400)
    const eligibility = await client.rpc('marketplace_review_eligibility', {
      p_order_id: orderId, p_subject_type: subjectType,
    })
    if (eligibility.error) throw new ListingApiError('Review eligibility unavailable.', 503)
    if (eligibility.data?.eligible !== true) throw new ListingApiError('Review photo upload is not allowed for this order.', 403)
    // Existing bounded image reader checks format, dimensions, animation and bytes.
    const image = await readAvatar(req)
    const repository = avatarRepository()
    const prepared = await client.rpc('marketplace_prepare_review_photo_upload', {
      p_order_id: orderId, p_subject_type: subjectType, p_action_id: actionId,
      p_slot: Number(slot), p_stored_sha256: image.storedHash,
    })
    if (prepared.error || prepared.data !== true) {
      const status = prepared.error?.code === '23505' ? 409 : prepared.error?.code === '42501' ? 403 : 503
      throw new ListingApiError(status === 409 ? 'This order has a different staged photo command. Retry the original selection.' : 'Review photo preparation failed.', status)
    }
    const path = `${user.id.toLowerCase()}/${orderId.toLowerCase()}/${actionId.toLowerCase()}/${slot}.webp`
    const storage = repository.client.storage.from('review-photos')
    const uploaded = await storage.upload(path, image.stored, { contentType: 'image/webp', upsert: false, cacheControl: '0' })
    if (uploaded.error) {
      const prior = await storage.download(path)
      if (prior.error || !prior.data || createHash('sha256').update(Buffer.from(await prior.data.arrayBuffer())).digest('hex') !== image.storedHash)
        throw new ListingApiError('Review photo upload failed. Please retry the original file.', 503)
    }
    const committed = await client.rpc('marketplace_commit_review_photo_upload', {
      p_order_id: orderId,
      p_action_id: actionId,
      p_slot: Number(slot),
      p_stored_sha256: image.storedHash,
    })
    if (committed.error || committed.data !== true) {
      const status = committed.error?.code === '42501' ? 403 : committed.error?.code === '23505' ? 409 : 503
      throw new ListingApiError('Review photo upload could not be finalized. Please retry.', status)
    }
    return res.status(200).json({ uploaded: true, slot: Number(slot) })
  } catch (error) {
    return res.status(error instanceof ListingApiError ? error.status : 503).json({
      error: error instanceof ListingApiError ? error.message : 'Review photo upload unavailable.',
    })
  }
}
