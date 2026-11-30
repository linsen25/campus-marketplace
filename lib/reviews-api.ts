import { marketplaceRequest } from '@/lib/listings-api'
import type {
  ReviewEligibility,
  ReviewReply,
  PublicReviewsPage,
  ReviewSummary,
  ReviewSubjectType,
  SavedReview,
  SubmittedReview,
} from '@/types/review'

// Invalidate mounted review readers only after an authoritative successful write.
const reviewChangeKey = 'uu-public-reviews-changed'
function notifyReviewChange() {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new Event(reviewChangeKey))
  try { window.localStorage.setItem(reviewChangeKey, String(Date.now())) } catch { /* Same-tab invalidation still works. */ }
}
export function subscribeReviewChanges(refresh: () => void) {
  if (typeof window === 'undefined') return () => {}
  const onStorage = (event: StorageEvent) => { if (event.key === reviewChangeKey) refresh() }
  const onVisible = () => { if (document.visibilityState === 'visible') refresh() }
  window.addEventListener(reviewChangeKey, refresh)
  window.addEventListener('storage', onStorage)
  window.addEventListener('focus', refresh)
  document.addEventListener('visibilitychange', onVisible)
  return () => {
    window.removeEventListener(reviewChangeKey, refresh)
    window.removeEventListener('storage', onStorage)
    window.removeEventListener('focus', refresh)
    document.removeEventListener('visibilitychange', onVisible)
  }
}

const base = (orderId: string) =>
  `/api/orders/${encodeURIComponent(orderId)}/review`

export function getReviewEligibility(
  orderId: string,
  subjectType: ReviewSubjectType
) {
  return marketplaceRequest<ReviewEligibility>(
    `${base(orderId)}?subjectType=${encodeURIComponent(subjectType)}`,
    'GET'
  )
}

export function submitOrderReview(input: {
  orderId: string
  subjectType: ReviewSubjectType
  ratingUnits: number
  comment: string
  quickTags: string[]
  actionId: string
  photoCount?: number
}) {
  return marketplaceRequest<SubmittedReview>(base(input.orderId), 'POST', {
    subjectType: input.subjectType,
    ratingUnits: input.ratingUnits,
    comment: input.comment,
    quickTags: input.quickTags,
    actionId: input.actionId,
    ...(input.photoCount === undefined ? {} : { photoCount: input.photoCount }),
  }).then((result) => { notifyReviewChange(); return result })
}

export function submitOrderReviewPair(input: {
  orderId: string
  reviews: [
    { subjectType: 'resale_seller' | 'shop'; ratingUnits: number; comment: string; quickTags: string[]; actionId: string },
    { subjectType: 'resale_product' | 'shop_product'; ratingUnits: number; comment: string; quickTags: string[]; actionId: string },
  ]
  photoCount?: number
}) {
  return marketplaceRequest<[SubmittedReview, SubmittedReview]>(base(input.orderId), 'POST', {
    reviews: input.reviews,
    ...(input.photoCount === undefined ? {} : { photoCount: input.photoCount }),
  }).then((result) => { notifyReviewChange(); return result })
}

export function getOrderReviews(orderId: string) {
  return marketplaceRequest<SavedReview[]>(
    `/api/orders/${encodeURIComponent(orderId)}/review-saved`,
    'GET'
  )
}

export function submitReviewReply(reviewId: string, reply: string) {
  return marketplaceRequest<ReviewReply>(
    `/api/reviews/${reviewId}/reply`,
    'POST',
    {
      reply,
    }
  ).then((result) => { notifyReviewChange(); return result })
}

export function getPublicReviewSummary(
  subjectType: ReviewSubjectType,
  subjectId: string
) {
  return marketplaceRequest<ReviewSummary>(
    `/api/reviews/summary?subjectType=${encodeURIComponent(
      subjectType
    )}&subjectId=${encodeURIComponent(subjectId)}`,
    'GET'
  )
}

export function getPublicReviews(input: {
  subjectType: ReviewSubjectType
  subjectId: string
  limit?: number
  before?: { reviewedAt: string; reviewId: string }
}) {
  const params = new URLSearchParams({
    subjectType: input.subjectType,
    subjectId: input.subjectId,
  })
  if (input.limit) params.set('limit', String(input.limit))
  if (input.before) {
    params.set('before', input.before.reviewedAt)
    params.set('beforeId', input.before.reviewId)
  }
  return marketplaceRequest<PublicReviewsPage>(
    `/api/reviews?${params.toString()}`,
    'GET'
  )
}

/** Upload a single immutable slot. Reuse the same action and file when retrying. */
export async function uploadReviewPhoto(input: {
  orderId: string
  subjectType: 'resale_product' | 'shop_product'
  actionId: string
  slot: number
  file: File
}): Promise<void> {
  const params = new URLSearchParams({
    subjectType: input.subjectType,
    actionId: input.actionId,
    slot: String(input.slot),
  })
  const response = await fetch(`${base(input.orderId)}-photo?${params}`, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'Content-Type': input.file.type, 'X-Marketplace-Request': '1' },
    body: input.file,
  })
  const result = await response.json().catch(() => null)
  if (!response.ok || result?.uploaded !== true)
    throw new Error(result?.error || 'Review photo upload failed. Please retry.')
}

/** Cancels only a still-staged batch. Submitted review photos remain immutable. */
export async function cancelReviewPhotoUpload(input: {
  orderId: string
  actionId: string
}): Promise<void> {
  const response = await fetch(
    `${base(input.orderId)}-photo?${new URLSearchParams({ actionId: input.actionId })}`,
    {
      method: 'DELETE',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'X-Marketplace-Request': '1' },
    }
  )
  const result = await response.json().catch(() => null)
  if (!response.ok || (result?.cancelled !== true && result?.reason !== 'not_found'))
    throw new Error(result?.error || 'Review photo cancellation failed. Please retry.')
}
