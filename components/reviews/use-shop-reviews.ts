import { useEffect, useState } from 'react'
import { useMarketplaceSession } from '@/components/listings/marketplace-session'
import { getPublicReviews, subscribeReviewChanges } from '@/lib/reviews-api'
import type { PublicReviewsPage, ReviewReply, ReviewSummary, SavedReview } from '@/types/review'

export function ratingBucket(review: SavedReview) { return Math.max(1, Math.min(5, Math.round(review.ratingUnits / 2))) }
export function sortReviews(reviews: SavedReview[], sort: string) {
  return [...reviews].sort((a,b) => sort === 'highest' ? b.ratingUnits-a.ratingUnits : sort === 'lowest' ? a.ratingUnits-b.ratingUnits : sort === 'oldest' ? Date.parse(a.reviewedAt)-Date.parse(b.reviewedAt) : Date.parse(b.reviewedAt)-Date.parse(a.reviewedAt))
}
export function useShopReviews(shopId: string | undefined, subjectType: 'shop' | 'resale_seller' | 'shop_product' = 'shop') {
  const actor = useMarketplaceSession().seller?.id
  const subjectScope = shopId ? `${subjectType}:${shopId}` : undefined
  const scope = actor && subjectScope ? `${actor}:${subjectScope}` : undefined
  const [state, setState] = useState<{ id?: string; reviews: SavedReview[]; summary: ReviewSummary | null; loading: boolean; error: string }>({ reviews: [], summary: null, loading: true, error: '' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => scope ? subscribeReviewChanges(() => setAttempt((value) => value + 1)) : undefined, [scope])
  useEffect(() => {
    let live = true
    setState(previous => previous.id === scope && !previous.loading && !previous.error ? previous : { id: scope, reviews: [], summary: null, loading: Boolean(shopId), error: '' })
    if (!shopId || !scope) return () => { live = false }
    const load = async () => {
      try {
        const rows: SavedReview[] = []; let before: PublicReviewsPage['nextCursor'] = null; let summary: ReviewSummary | null = null
        for (let page = 0; page < 100; page++) {
          const result: PublicReviewsPage = await getPublicReviews({ subjectType, subjectId:shopId, limit:50, before:before ?? undefined })
          if (!live) return
          summary = result.summary; rows.push(...result.reviews); before = result.nextCursor
          if (!before) { setState({ id:scope, reviews:Array.from(new Map(rows.map(row => [row.reviewId,row])).values()), summary, loading:false, error:'' }); return }
        }
        throw new Error('Too many reviews to calculate complete statistics. Please retry later.')
      } catch (cause) { if (live) setState({ id:scope, reviews:[], summary:null, loading:false, error:cause instanceof Error ? cause.message : 'Unable to load reviews.' }) }
    }
    void load(); return () => { live = false }
  }, [shopId, subjectType, scope, attempt])
  const current = state.id === scope ? state : { reviews:[], summary:null, loading:Boolean(shopId), error:'' }
  return { ...current, retry: () => setAttempt(n => n+1), updateReply: (id: string, reply: ReviewReply) => setState(previous => ({ ...previous, reviews:previous.reviews.map(row => row.reviewId === id ? {...row,reply} : row) })) }
}
