import { useEffect, useState } from 'react'

import { getPublicReviews, subscribeReviewChanges } from '@/lib/reviews-api'
import type {
  PublicReviewsPage,
  ReviewSubjectType,
  ReviewSummary,
  SavedReview,
} from '@/types/review'

export function useProductReviews(
  subjectType: Extract<ReviewSubjectType, 'shop_product' | 'resale_product'>,
  listingId: string
) {
  const [state, setState] = useState<{
    key?: string
    reviews: SavedReview[]
    summary: ReviewSummary | null
    loading: boolean
    error: string
  }>({ reviews: [], summary: null, loading: true, error: '' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => subscribeReviewChanges(() => setAttempt((value) => value + 1)), [])
  const key = `${subjectType}:${listingId}`

  useEffect(() => {
    let live = true
    setState({ key, reviews: [], summary: null, loading: true, error: '' })
    const load = async () => {
      const rows = new Map<string, SavedReview>()
      let result: PublicReviewsPage = await getPublicReviews({ subjectType, subjectId: listingId, limit: 10 })
      for (let page = 0; page < 100; page += 1) {
        if (!live) return
        if (result.summary.subjectType !== subjectType || result.summary.subjectId !== listingId) throw new Error('Product review identity mismatch.')
        result.reviews.forEach(row => { if (row.subjectType !== subjectType) throw new Error('Product review subject mismatch.'); rows.set(row.reviewId,row) })
        if (!result.nextCursor) {
          setState({ key, reviews: Array.from(rows.values()), summary: result.summary, loading: false, error: '' })
          return
        }
        result = await getPublicReviews({ subjectType, subjectId: listingId, limit: 50, before: result.nextCursor })
      }
      throw new Error('Too many product reviews to load. Please retry later.')
    }
    void load()
      .catch((cause: unknown) => {
        if (!live) return
        setState({
          key,
          reviews: [],
          summary: null,
          loading: false,
          error:
            cause instanceof Error
              ? cause.message
              : 'Unable to load product reviews.',
        })
      })
    return () => {
      live = false
    }
  }, [key, listingId, subjectType, attempt])

  const current =
    state.key === key
      ? state
      : { reviews: [], summary: null, loading: true, error: '' }
  return { ...current, retry: () => setAttempt((value) => value + 1) }
}
