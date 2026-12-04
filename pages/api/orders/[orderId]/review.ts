import type { NextApiRequest, NextApiResponse } from 'next'

import { ListingApiError } from '@/lib/listing-validation'
import {
  requireMarketplaceUser,
  requireSameOriginWrite,
} from '@/lib/server/marketplace-auth'
import { prepareReviewText } from '@/lib/server/content-safety-review-write'
import { createMarketplaceClient } from '@/lib/supabase/server'
import {
  REVIEW_COMMENT_MAX_LENGTH,
  reviewQuickTagsAllowed,
  type ReviewSubjectType,
} from '@/types/review'

const subjects: readonly ReviewSubjectType[] = [
  'resale_seller',
  'shop',
  'shop_product',
  'resale_product',
]

function subject(value: unknown): ReviewSubjectType {
  if (
    typeof value !== 'string' ||
    !subjects.includes(value as ReviewSubjectType)
  )
    throw new ListingApiError('Choose a valid review subject.')
  return value as ReviewSubjectType
}

function uuid(value: unknown, field: string) {
  if (
    typeof value !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value
    )
  )
    throw new ListingApiError(`Invalid ${field}.`)
  return value
}

function unavailable(error: unknown) {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code?: unknown }).code)
      : ''
  if (code === 'PGRST202')
    return new ListingApiError(
      'Reviews are not available until the review service is deployed.',
      503
    )
  if (code === '42501') return new ListingApiError('Review is not permitted for this account.', 403)
  if (code === '23505') return new ListingApiError('This review or photo command conflicts with a previous submission. Refresh the order before retrying.', 409)
  const message =
    error && typeof error === 'object' && 'message' in error
      ? String((error as { message?: unknown }).message)
      : ''
  // Receipt enforcement is intentionally fail-closed after its migration is
  // present.  Expose it as a retryable service outage instead of incorrectly
  // telling a buyer that an otherwise eligible review is invalid.
  if (code === '23514' && message === 'Content safety approval is required.')
    return new ListingApiError('Content safety service is temporarily unavailable. Please retry.', 503)
  if (code === '23514' || code === '22P02') return new ListingApiError('Review or photo submission is invalid or no longer eligible. Check your selection and retry.', 400)
  return error
}

function parseReview(body: Record<string, unknown>) {
  const reviewSubject = subject(body.subjectType)
  const ratingUnits = body.ratingUnits
  if (typeof ratingUnits !== 'number' || !Number.isInteger(ratingUnits) || ratingUnits < 1 || ratingUnits > 10)
    throw new ListingApiError('Choose a rating between 0.5 and 5.0.')
  const comment = typeof body.comment === 'string' ? body.comment : ''
  if (comment.length > REVIEW_COMMENT_MAX_LENGTH)
    throw new ListingApiError(
      `Review text must be at most ${REVIEW_COMMENT_MAX_LENGTH} characters.`
    )
  if (
    !Array.isArray(body.quickTags) ||
    body.quickTags.length > 8 ||
    body.quickTags.some(
      (tag: unknown) =>
        typeof tag !== 'string' || !tag.trim() || tag.trim().length > 64
    )
  )
    throw new ListingApiError('Choose valid review tags.')
  const quickTags = (body.quickTags as string[]).map(tag => tag.trim())
  if (!reviewQuickTagsAllowed(reviewSubject, ratingUnits, quickTags))
    throw new ListingApiError('Choose valid review tags.')
  const actionId = uuid(body.actionId, 'review action ID')
  return { subjectType: reviewSubject, ratingUnits, comment, quickTags, actionId }
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  res.setHeader('Cache-Control', 'private, no-store')
  try {
    const orderId = uuid(req.query.orderId, 'order ID')
    const client = createMarketplaceClient({ req, res })
    const user = await requireMarketplaceUser(client)
    if (req.method === 'GET') {
      const reviewSubject = subject(req.query.subjectType)
      const { data, error } = await client.rpc(
        'marketplace_review_eligibility',
        {
          p_order_id: orderId,
          p_subject_type: reviewSubject,
        }
      )
      if (error) throw unavailable(error)
      if (!data || typeof data !== 'object')
        throw new ListingApiError('Review eligibility is unavailable.', 503)
      return res.status(200).json(data)
    }
    if (req.method === 'POST') {
      requireSameOriginWrite(req)
      const body = req.body && typeof req.body === 'object' ? req.body : null
      if (!body || Array.isArray(body))
        throw new ListingApiError('Provide a valid review.')
      if ('reviews' in body) {
        if (!Array.isArray(body.reviews) || body.reviews.length !== 2 || body.reviews.some((entry: unknown) => !entry || typeof entry !== 'object' || Array.isArray(entry)))
          throw new ListingApiError('Provide two valid reviews.')
        const [service, product] = body.reviews.map(parseReview)
        if (!((service.subjectType === 'resale_seller' && product.subjectType === 'resale_product') || (service.subjectType === 'shop' && product.subjectType === 'shop_product')) || service.actionId === product.actionId)
          throw new ListingApiError('Choose a valid review pair.')
        const args = { p_order_id: orderId, p_service: service, p_product: product }
        if ('photoCount' in body && (typeof body.photoCount !== 'number' || !Number.isInteger(body.photoCount) || body.photoCount < 1 || body.photoCount > 6))
          throw new ListingApiError('Choose one to six review photos.')
        if ('photoCount' in body && process.env.UU_REVIEW_PHOTOS_ENABLED !== '1')
          throw new ListingApiError('Review photo submission is not enabled.', 503)
        await prepareReviewText(client, user.id, orderId, [service, product])
        const { data, error } = 'photoCount' in body
          ? await client.rpc('marketplace_submit_order_review_with_photos', { ...args, p_photo_count: body.photoCount })
          : await client.rpc('marketplace_submit_order_review_pair', args)
        if (error) throw unavailable(error)
        if (!Array.isArray(data) || data.length !== 2)
          throw new ListingApiError('Review submission is unavailable.', 503)
        return res.status(200).json(data)
      }
      const { subjectType: reviewSubject, ratingUnits, comment, quickTags, actionId } = parseReview(body)
      if ('photoCount' in body) {
        if (reviewSubject !== 'shop_product' && reviewSubject !== 'resale_product')
          throw new ListingApiError('Only product reviews may include photos.')
        if (typeof body.photoCount !== 'number' || !Number.isInteger(body.photoCount) || body.photoCount < 1 || body.photoCount > 6)
          throw new ListingApiError('Choose one to six review photos.')
        if (process.env.UU_REVIEW_PHOTOS_ENABLED !== '1')
          throw new ListingApiError('Review photo submission is not enabled.', 503)
        await prepareReviewText(client, user.id, orderId, [{ subjectType: reviewSubject, ratingUnits, comment, quickTags, actionId }])
        const { data, error } = await client.rpc('marketplace_submit_remaining_product_review_with_photos', {
          p_order_id: orderId,
          p_product: { subjectType: reviewSubject, ratingUnits, comment, quickTags, actionId },
          p_photo_count: body.photoCount,
        })
        if (error) throw unavailable(error)
        if (!data || typeof data !== 'object' || Array.isArray(data) || data.subjectType !== reviewSubject)
          throw new ListingApiError('Review submission is unavailable.', 503)
        return res.status(200).json(data)
      }
      await prepareReviewText(client, user.id, orderId, [{ subjectType: reviewSubject, ratingUnits, comment, quickTags, actionId }])
      const { data, error } = await client.rpc(
        'marketplace_submit_order_review',
        {
          p_order_id: orderId,
          p_subject_type: reviewSubject,
          p_rating_units: ratingUnits,
          p_comment: comment,
          p_quick_tags: quickTags.map((tag: string) => tag.trim()),
          p_action_id: actionId,
        }
      )
      if (error) throw unavailable(error)
      if (!data || typeof data !== 'object')
        throw new ListingApiError('Review submission is unavailable.', 503)
      return res.status(200).json(data)
    }
    res.setHeader('Allow', 'GET, POST')
    return res.status(405).json({ error: 'Method not allowed.' })
  } catch (error) {
    const status = error instanceof ListingApiError ? error.status : 503
    return res.status(status).json({
      error:
        error instanceof ListingApiError
          ? error.message
          : 'Review service unavailable. Please retry.',
    })
  }
}
