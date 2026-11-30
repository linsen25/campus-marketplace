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
    void getPublicReviews({ subjectType, subjectId: listingId, limit: 10 })
      .then((result: PublicReviewsPage) => {
        if (!live) return
        setState({
          key,
          reviews: result.reviews,
          summary: result.summary,
          loading: false,
          error: '',
        })
      })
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
