import { ListingApiError } from '@/lib/listing-validation'
import type { MarketplaceClient } from '@/lib/supabase/server'
import type { SavedReview } from '@/types/review'

export async function withReviewPhotos(client: MarketplaceClient, reviews: SavedReview[]): Promise<SavedReview[]> {
  if (!reviews.length || process.env.UU_REVIEW_PHOTOS_ENABLED !== '1') return reviews
  const result = await client.rpc('marketplace_get_review_photo_urls', { p_review_ids: reviews.map((review) => review.reviewId) })
  if (result.error || !result.data || typeof result.data !== 'object' || Array.isArray(result.data))
    throw new ListingApiError('Review photos are unavailable.', 503)
  return reviews.map((review) => {
    const urls = result.data[review.reviewId]
    if (!Array.isArray(urls) || urls.length > 6 || urls.some((url: unknown) => typeof url !== 'string' || !url.startsWith('/api/reviews/photos/')))
      throw new ListingApiError('Invalid review photo projection.', 503)
    return { ...review, photoUrls: urls }
  })
}
