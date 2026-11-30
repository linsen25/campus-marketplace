import { RatingStars } from '@/components/reviews/rating-stars'
import { ReviewCard } from '@/components/reviews/review-card'
import { useProductReviews } from '@/components/reviews/use-product-reviews'
import type { Listing } from '@/types/listing'

/** Public product reviews are listing-scoped; they never reuse Shop/Seller IDs. */
export function ProductReviews({ listing }: { listing: Listing }) {
  const subjectType =
    listing.listingChannel === 'shop' ? 'shop_product' : 'resale_product'
  const data = useProductReviews(subjectType, listing.id)
  return (
    <section aria-label="Product reviews">
      <h4>Product reviews</h4>
      {data.loading ? (
        <p role="status">Loading reviews...</p>
      ) : data.error ? (
        <p role="alert">
          {data.error}{' '}
          <button type="button" onClick={data.retry}>
            Retry
          </button>
        </p>
      ) : (
        <>
          {data.summary && (
            <RatingStars
              rating={data.summary.averageRating}
              count={data.summary.reviewCount}
              emptyLabel="New · No reviews yet"
            />
          )}
          {data.reviews.length ? (
            <div style={{ display: 'grid', gap: 12, marginTop: 12 }}>
              {data.reviews.map((review) => (
                <ReviewCard key={review.reviewId} review={review} />
              ))}
            </div>
          ) : (
            <p role="status">No reviews yet.</p>
          )}
        </>
      )}
    </section>
  )
}
