import { ContentReadError } from '@/components/listings/content-state-error'
import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { FadingDialog } from '@/components/ui/fading-dialog'
import { DialogCloseButton } from '@/components/ui/dialog-close-button'
import { Skeleton } from '@/components/ui/skeleton'
import { ReviewListSkeleton } from './review-loading'
import styles from './review-card.module.css'
import { RatingStars } from '@/components/reviews/rating-stars'
import { ReviewCard } from '@/components/reviews/review-card'
import { useProductReviews } from '@/components/reviews/use-product-reviews'
import type { Listing } from '@/types/listing'

/** Public product reviews are listing-scoped; they never reuse Shop/Seller IDs. */
export function ProductReviews({ listing }: { listing: Listing }) {
  const subjectType =
    listing.listingChannel === 'shop' ? 'shop_product' : 'resale_product'
  const data = useProductReviews(subjectType, listing.id)
  return <ProductReviewContent data={data} variant={subjectType === 'shop_product' ? 'green' : 'purple'} />
}

function ProductReviewContent({ data, variant = 'green' }: { data: ReturnType<typeof useProductReviews>; variant?: 'green' | 'purple' }) {
  return (
    <section aria-label="Product reviews" className={styles.productReviewContent}>
      <h4>Product reviews</h4>
      {data.loading ? (
        <ReviewListSkeleton />
      ) : data.error ? (
        <ContentReadError title="Unable to load product reviews" message={data.error} variant={variant} onRetry={data.retry} />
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

/** Market uses a compact entry, not an embedded review list. The same reader serves the dialog. */
export function ShopProductReviewEntry({ listing }: { listing: Listing }) {
  const data = useProductReviews('shop_product', listing.id)
  const [open, setOpen] = useState(false)
  return <>
    {data.loading ? <Skeleton className={styles.productRatingLoading} role="status" aria-label="Loading product rating" /> :
      <button type="button" className={styles.productRatingEntry} aria-haspopup="dialog" aria-label="View product reviews" onClick={() => setOpen(true)}>
        {data.error ? <span>Product reviews unavailable</span> : data.summary ? <RatingStars rating={data.summary.averageRating} count={data.summary.reviewCount} emptyLabel="No product reviews yet"/> : <span>Product reviews</span>}
        <ChevronRight size={17} aria-hidden="true" />
      </button>}
    {open && <FadingDialog className={styles.productReviewsDialog} aria-label="Product reviews" onRequestClose={() => setOpen(false)} focusAtTop>
      <div className={styles.productReviewsHeader}><strong>{listing.title}</strong><DialogCloseButton aria-label="Close product reviews" onClick={() => setOpen(false)}/></div>
      <ProductReviewContent data={data}/>
    </FadingDialog>}
  </>
}
