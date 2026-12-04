export type ReviewSubjectType = 'resale_seller' | 'shop' | 'shop_product' | 'resale_product'

/** Buyer reviews are intentionally brief; seller replies retain their own limit. */
export const REVIEW_COMMENT_MAX_LENGTH = 200

export type ReviewEligibility = {
  eligible: boolean
  reason: string | null
  expiresAt: string | null
  alreadyReviewed: boolean
}

export type SubmittedReview = {
  reviewId: string
  orderId: string
  subjectType: ReviewSubjectType
  reviewedAt: string
  idempotent: boolean
}

export type ReviewDraft = {
  ratingUnits: number | null
  quickTags: string[]
  comment: string
}

export type ReviewReply = { reply: string; repliedAt: string }

export type SavedReview = {
  reviewId: string
  orderId?: string
  subjectType: ReviewSubjectType
  ratingUnits: number
  comment: string | null
  quickTags: string[]
  reviewedAt: string
  completedAt?: string
  reviewerName?: string
  reviewerAvatarUrl?: string
  productTitle?: string
  productImageUrl?: string
  photoUrls?: string[]
  reply: ReviewReply | null
  canReply?: boolean
}

export type ReviewSummary = {
  subjectType: ReviewSubjectType
  subjectId: string
  reviewCount: number
  averageRating: number | null
}

export type PublicReviewsPage = {
  reviews: SavedReview[]
  summary: ReviewSummary
  nextCursor: { reviewedAt: string; reviewId: string } | null
}

const serviceTags = {
  low: ['Slow Response', 'Poor Communication', 'Unfriendly', 'Unreliable', 'Poor Service'],
  mid: ['As Expected', 'Fair Service', 'Decent Communication', 'Room for Improvement'],
  high: ['Friendly', 'Fast Response', 'Great Communication', 'Helpful', 'Reliable', 'Great Service'],
}
const tags: Record<'seller' | 'shop' | 'product', Record<'low' | 'mid' | 'high', string[]>> = {
  seller: {
    low: ['Slow Response', 'Poor Communication', 'Unfriendly', 'Unreliable', 'Difficult Interaction'],
    mid: ['As Expected', 'Fair Experience', 'Decent Communication', 'Room for Improvement'],
    high: ['Friendly', 'Fast Response', 'Great Communication', 'Helpful', 'Reliable', 'Great Experience'],
  },
  shop: serviceTags,
  product: {
    low: ['Poor Quality', 'Not as Described', 'Damaged', 'Overpriced', 'Poor Condition', 'Disappointing'],
    mid: ['Fair Price', 'Acceptable Quality', 'As Expected', 'Decent Condition'],
    high: ['Great Quality', 'Great Value', 'As Described', 'Excellent Condition', 'Worth Buying', 'Would Recommend'],
  },
}

export function reviewSubjectGroup(subject: ReviewSubjectType) {
  return subject === 'resale_seller'
    ? 'seller'
    : subject === 'shop'
    ? 'shop'
    : 'product'
}

function ratingGroup(units: number | null): 'low' | 'mid' | 'high' {
  if (!units || units <= 4) return 'low'
  if (units <= 7) return 'mid'
  return 'high'
}

export function reviewTagChoices(
  subjectType: ReviewSubjectType,
  ratingUnits: number | null,
  fulfillment?: 'on_campus' | 'delivery'
) {
  const band = ratingUnits ? ratingGroup(ratingUnits) : 'mid'
  const extra = fulfillment === 'delivery'
    ? { high: ['Fast Delivery', 'Careful Delivery'], mid: ['Reasonable Delivery Time'], low: ['Slow Delivery', 'Poor Delivery Service'] }[band]
    : fulfillment === 'on_campus'
    ? { high: ['On Time', 'Smooth Handoff'], mid: ['Acceptable Meetup'], low: ['Late Arrival', 'Difficult Meetup'] }[band] : []
  return [...tags[reviewSubjectGroup(subjectType)][band], ...(reviewSubjectGroup(subjectType) === 'product' ? [] : extra)]
}

/** Server validation of fixed tags. Delivery mode is not inferred from client input. */
export function reviewQuickTagsAllowed(subjectType: ReviewSubjectType, ratingUnits: number, quickTags: readonly string[]) {
  const allowed = new Set([
    ...reviewTagChoices(subjectType, ratingUnits, 'on_campus'),
    ...reviewTagChoices(subjectType, ratingUnits, 'delivery'),
  ])
  return quickTags.length <= 8 && new Set(quickTags).size === quickTags.length && quickTags.every(tag => allowed.has(tag))
}
