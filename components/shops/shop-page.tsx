import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/router'
import { ChevronDown, Info, LoaderCircle, MessageCircle, Star } from 'lucide-react'

import marketStyles from '@/components/listings/market-layout.module.css'
import gridStyles from '@/components/infinite-grid.module.css'
import { MarketListingFeed } from '@/components/listings/market-listing-feed'
import { MarketPagination } from '@/components/listings/market-pagination'
import { PublishedListingCard } from '@/components/listings/published-listing-card'
import { ListingSkeletonGrid } from '@/components/ui/workspace-skeletons'
import FilterInteraction from '@/components/filter-interaction'
import PulseHeart from '@/components/react-bits/pulse-heart'
import ShiningButton from '@/components/animata/button/shining-button'
import { useMarketScroll } from '@/hooks/use-market-scroll'
import { usePublicShopRead } from '@/hooks/use-public-shop-read'
import { useShopFavorite } from '@/hooks/use-shop-favorites'
import { useMarketplaceSession } from '@/components/listings/marketplace-session'
import { readPublicShop } from '@/lib/public-shop-api'
import type { PublicShop, PublicShopResult } from '@/types/shop'

import styles from './shop.module.css'
import detailStyles from './shop-market-detail.module.css'
import {
  ShopStorefrontBackdrop,
  ShopStorefrontHero,
} from './shop-storefront-preview'
import { useContactShop } from './use-contact-shop'
import { ReviewCard } from '@/components/reviews/review-card'
import { RatingStars } from '@/components/reviews/rating-stars'
import { ratingBucket, sortReviews, useShopReviews } from '@/components/reviews/use-shop-reviews'

export function ShopPage({
  embedded = false,
  revalidatePublicShop = !embedded,
  ...initial
}: PublicShop & { embedded?: boolean; revalidatePublicShop?: boolean }) {
  const router = useRouter()
  const session = useMarketplaceSession()
  const contact = useContactShop(initial.shop.id || '')
  const favorite = useShopFavorite(initial.shop.id)
  const targetId =
    router.isReady &&
    typeof router.query.listing === 'string' &&
    router.query.listing.length <= 128
      ? router.query.listing
      : undefined
  const [targetPage, setTargetPage] = useState<number | null>(null)
  const [openTargetId, setOpenTargetId] = useState<string | undefined>()
  const [targetError, setTargetError] = useState('')
  const [isApp, setIsApp] = useState(false)
  const [page, setPage] = useState(1)
  const [reviewsExpanded, setReviewsExpanded] = useState(false)
  const [storyExpanded, setStoryExpanded] = useState(false)
  const [reviewSortOpen, setReviewSortOpen] = useState(false)
  const [reviewMoodOpen, setReviewMoodOpen] = useState(false)
  const [reviewSort, setReviewSort] = useState('newest')
  const [reviewMood, setReviewMood] = useState('all')
  const start = useRef<HTMLDivElement>(null)
  const { animateTo, cancel } = useMarketScroll()
  const initialResult: PublicShopResult = {
    ...initial,
    state: 'available',
  }
  const result = usePublicShopRead(
    `${initial.shop.username}:${page}`,
    (signal) =>
      !revalidatePublicShop && page === 1
        ? Promise.resolve(initialResult)
        : readPublicShop(initial.shop.username, { page, pageSize: 15 }, signal),
    initialResult
  )
  const data = result.data?.state === 'available' ? result.data : undefined

  // Search ONLY the current Shop's public, eligible listings. This validates
  // the target belongs to this Shop and finds its actual pagination position.
  // The API uses the same pageSize/order as the visible Shop page.
  useEffect(() => {
    setTargetPage(null)
    setOpenTargetId(undefined)
    setTargetError('')
    if (!targetId) return undefined
    const abort = new AbortController()
    const locate = async () => {
      try {
        for (let candidate = 1; candidate <= 100; candidate += 1) {
          const response = await readPublicShop(
            initial.shop.username,
            { page: candidate, pageSize: 15 },
            abort.signal
          )
          if (abort.signal.aborted) return
          if (
            response.state !== 'available' ||
            response.shop.sellerProfileId !== initial.shop.sellerProfileId
          ) {
            setTargetError('This shop is no longer available.')
            return
          }
          if (response.listings.some((item) => item.id === targetId)) {
            setTargetPage(candidate)
            setPage(candidate)
            return
          }
          if (!response.hasNextPage) {
            setTargetError('This product is no longer available in this shop.')
            return
          }
        }
        setTargetError('Unable to locate this product in the shop.')
      } catch {
        if (!abort.signal.aborted)
          setTargetError('Unable to locate this product. Please retry.')
      }
    }
    void locate()
    return () => abort.abort()
  }, [initial.shop.username, initial.shop.sellerProfileId, targetId])

  // Keep the steps separate: Shop route -> page -> card near top -> Expand.
  // A stale or unowned listing cannot be auto-opened.
  useEffect(() => {
    if (
      !targetId ||
      targetPage !== page ||
      !data ||
      result.loading ||
      !data.listings.some((item) => item.id === targetId)
    )
      return undefined
    let expandTimer: number | undefined
    const positionTimer = window.setTimeout(() => {
      const target = Array.from(
        document.querySelectorAll<HTMLElement>('[data-published-listing]')
      ).find((node) => node.dataset.publishedListing === targetId)
      if (!target) {
        setTargetError('The product card could not be positioned.')
        return
      }
      const stickyHeader = document.querySelector<HTMLElement>('main > header')
      const headerHeight = stickyHeader?.getBoundingClientRect().height ?? 0
      const destination = Math.max(
        0,
        window.scrollY + target.getBoundingClientRect().top - headerHeight - 24
      )
      const reduced = window.matchMedia(
        '(prefers-reduced-motion: reduce)'
      ).matches
      window.scrollTo({
        top: destination,
        behavior: reduced ? 'auto' : 'smooth',
      })
      expandTimer = window.setTimeout(
        () => setOpenTargetId(targetId),
        reduced ? 100 : 700
      )
    }, 650)
    return () => {
      window.clearTimeout(positionTimer)
      if (expandTimer !== undefined) window.clearTimeout(expandTimer)
    }
  }, [data, page, result.loading, targetId, targetPage])
  const shop = data?.shop || initial.shop
  const listings = data?.listings || []
  const reviewData = useShopReviews(shop.id)
  const visibleReviews = sortReviews(reviewData.reviews.filter(row => reviewMood === 'all' || (reviewMood === 'good' ? row.ratingUnits > 6 : row.ratingUnits <= 6)), reviewSort)
  const reviewsComplete = reviewData.summary?.reviewCount === reviewData.reviews.length && !reviewData.loading && !reviewData.error
  const fallbackImage = shop.imageUrl || shop.avatarUrl
  const shopLogoUrl = `/api/shop/logo-image/${encodeURIComponent(
    shop.username
  )}`
  useEffect(() => {
    const query = window.matchMedia('(max-width: 1023px)')
    const update = () => setIsApp(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  const returnToTop = () => {
    cancel()
    if (start.current)
      animateTo(window.scrollY + start.current.getBoundingClientRect().top)
  }
  const Surface = embedded ? 'section' : 'main'
  const ownShop = session.seller?.id === shop.sellerProfileId
  const canContact = !session.loading && !ownShop && Boolean(shop.id)
  return (
    <Surface data-uu-shop-market="true" className={embedded ? styles.embeddedSurface : styles.surface}>
      <div
        className={
          embedded
            ? styles.embeddedPage
            : `${marketStyles.content} ${styles.page}`
        }
      >
        <div className={`${styles.storefront} ${detailStyles.marketStorefront}`}>
          {targetError && <p role="alert">{targetError}</p>}
          {result.error && (
            <p role="alert">
              {result.error}{' '}
              <button type="button" onClick={() => result.retry()}>
                Retry
              </button>
            </p>
          )}
          {result.loading && !data && (
            <ListingSkeletonGrid
              className={gridStyles.grid}
              count={6}
            />
          )}
          {result.data?.state === 'unavailable' && (
            <p role="status">This shop is temporarily unavailable.</p>
          )}
          {result.data?.state === 'not_found' && (
            <p role="status">Shop not found.</p>
          )}
          {data && (
            <>
              <div className={detailStyles.marketHero}>
                <ShopStorefrontBackdrop imageUrl={shopLogoUrl} fallbackImage={fallbackImage} />
                <div className={detailStyles.marketHeroIdentity}>
                  <ShopStorefrontHero
                    shop={{
                      name: shop.shopName,
                      imageUrl: shopLogoUrl,
                      category: shop.category,
                      description: shop.description,
                      about: shop.about ?? null,
                      emailVerified: Boolean(shop.emailVerified),
                      // Never infer UWO verification from public Shop data.
                      uwoVerified: false,
                      membershipTier: shop.badgeTier ?? null,
                    }}
                    imageUrl={shopLogoUrl}
                    fallbackImage={fallbackImage}
                    headingLevel="h1"
                    showFavorite={false}
                    ratingDisplay={
                      reviewData.summary ? <RatingStars rating={reviewData.summary.averageRating} count={reviewData.summary.reviewCount} emptyLabel="New Shop · No reviews yet" /> : <span>{reviewData.error ? 'Reviews unavailable' : 'Loading rating...'}</span>
                    }
                  />
                </div>
                <section className={detailStyles.marketHeroAbout} aria-label="About the Shop">
                  <h2>
                    About the Shop <Info size={17} aria-hidden="true" />
                  </h2>
                  <p>{shop.description || 'No shop introduction yet.'}</p>
                  {shop.tags?.length ? (
                    <ul className={detailStyles.shopTags} aria-label="Shop tags">
                      {shop.tags.map((tag) => (
                        <li key={tag}>{tag}</li>
                      ))}
                    </ul>
                  ) : null}
                </section>
                <div className={detailStyles.marketHeroActions}>
                  <ShiningButton
                    variant="green"
                    showArrow={!contact.busy}
                    disabled={!canContact}
                    loading={contact.busy}
                    onClick={contact.contact}
                  >
                    {contact.busy ? (
                      <LoaderCircle size={19} className={detailStyles.contactSpinner} aria-hidden="true" />
                    ) : (
                      <MessageCircle size={19} aria-hidden="true" />
                    )}
                    {contact.busy ? 'Opening chat...' : 'Contact Shop'}
                  </ShiningButton>
                  <PulseHeart
                    liked={favorite.liked}
                    disabled={favorite.disabled}
                    confirmOnChange
                    showCount={false}
                    size={19}
                    idleColor="#e8e8ec"
                    likedColor="#ff4d6d"
                    pillColor="transparent"
                    className={detailStyles.shopLikeHeart}
                    label={favorite.liked ? 'Unlike Shop' : 'Like Shop'}
                    onChange={(liked) => favorite.change(liked)}
                  />
                </div>
              </div>
              <div
                  id="market-shop-rating-distribution"
                  className={`${detailStyles.heroRatingRegion} ${detailStyles.foldRegion}`}
                  data-expanded={reviewsExpanded}
                >
                  <div className={detailStyles.foldInner}>
                    <div className={detailStyles.heroRatingInner}>
                      <div className={detailStyles.ratingSummaryCards}>
                        <div className={detailStyles.ratingSummaryCard}>
                          <ShopStorefrontBackdrop imageUrl={shopLogoUrl} fallbackImage={fallbackImage} />
                          <span className={detailStyles.ratingSummaryIcon} aria-hidden="true"><Star size={24} /></span>
                          <div>
                            <span className={detailStyles.ratingSummaryLabel}>Average Rating</span>
                            <strong>{reviewData.summary?.averageRating?.toFixed(1) ?? '—'} <small>/ 5</small></strong>
                            <span className={detailStyles.ratingSummaryNote}>{reviewData.summary ? (reviewData.summary.reviewCount === 0 ? 'No ratings yet' : `Based on ${reviewData.summary.reviewCount} reviews`) : reviewData.error ? 'Ratings unavailable' : 'Loading rating...'}</span>
                          </div>
                        </div>
                        <div className={detailStyles.ratingSummaryCard}>
                          <ShopStorefrontBackdrop imageUrl={shopLogoUrl} fallbackImage={fallbackImage} />
                          <span className={detailStyles.ratingSummaryIcon} aria-hidden="true"><MessageCircle size={24} /></span>
                          <div>
                            <span className={detailStyles.ratingSummaryLabel}>Total Reviews</span>
                            <strong>{reviewData.summary?.reviewCount ?? '—'}</strong>
                            <span className={detailStyles.ratingSummaryNote}>{reviewData.summary ? (reviewData.summary.reviewCount === 0 ? 'No reviews yet' : 'Customer reviews') : reviewData.error ? 'Reviews unavailable' : 'Loading reviews...'}</span>
                          </div>
                        </div>
                      </div>
                      <div className={detailStyles.ratingSummaryDistribution}>
                        <ShopStorefrontBackdrop imageUrl={shopLogoUrl} fallbackImage={fallbackImage} />
                        <div className={detailStyles.heroRatingHeading}>
                          <strong>Rating Distribution</strong>
                          <span>{reviewsComplete ? `${reviewData.reviews.length} reviews` : '—'}</span>
                        </div>
                        <div className={detailStyles.heroRatingBars} aria-label="Rating distribution">
                          {[5, 4, 3, 2, 1].map((stars) => (
                            <div className={detailStyles.heroRatingBar} key={stars}>
                              <span>{stars} ★</span>
                              <progress className={detailStyles.heroRatingTrack} max={reviewData.reviews.length || 1} value={reviewsComplete ? reviewData.reviews.filter(row => ratingBucket(row) === stars).length : 0}/>
                              <span>{reviewsComplete ? reviewData.reviews.filter(row => ratingBucket(row) === stars).length : '—'}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
              </div>
              {contact.error && <p role="alert">{contact.error}</p>}
              {favorite.error && (
                <p role="alert">
                  {favorite.error}{' '}
                  <button type="button" onClick={() => favorite.retry()}>
                    Retry
                  </button>
                </p>
              )}
            </>
          )}
        </div>
        {data && (
          <div className={detailStyles.marketSections}>
            <section className={detailStyles.reviewSection} aria-label="Shop Reviews">
              <div className={detailStyles.reviewHeading} data-expanded={reviewsExpanded}>
                <h2>Shop Reviews{reviewData.summary ? ` (${reviewData.summary.reviewCount})` : ''}</h2>
                <div className={detailStyles.reviewControls} data-expanded={reviewsExpanded}>
                  {reviewsExpanded && (
                    <>
                    <FilterInteraction
                      appearance="select"
                      label="Sort"
                      options={[
                        { value: 'newest', label: 'Newest' },
                        { value: 'oldest', label: 'Oldest' },
                        { value: 'highest', label: 'Highest rated' },
                        { value: 'lowest', label: 'Lowest rated' },
                      ]}
                      value={reviewSort}
                      onChange={setReviewSort}
                      isOpen={reviewSortOpen}
                      onOpenChange={(open) => {
                        setReviewSortOpen(open)
                        if (open) setReviewMoodOpen(false)
                      }}
                      triggerClassName={detailStyles.reviewFilterTrigger}
                      panelTheme="light"
                      hasChevron
                    />
                    <FilterInteraction
                      appearance="select"
                      label={reviewMood === 'all' ? 'All' : reviewMood === 'good' ? '3.5+' : '1–3'}
                      options={[
                        { value: 'all', label: 'All reviews' },
                        { value: 'good', label: '3.5–5 stars' },
                        { value: 'bad', label: '1–3 stars' },
                      ]}
                      value={reviewMood}
                      onChange={setReviewMood}
                      isOpen={reviewMoodOpen}
                      onOpenChange={(open) => {
                        setReviewMoodOpen(open)
                        if (open) setReviewSortOpen(false)
                      }}
                      triggerClassName={detailStyles.reviewFilterTrigger}
                      panelTheme="light"
                      hasChevron
                    />
                    </>
                  )}
                  <span className={detailStyles.foldAction}>
                    <ShiningButton
                      variant="outline"
                      showArrow={false}
                      ariaExpanded={reviewsExpanded}
                      ariaControls="market-shop-review-content"
                      onClick={() => {
                        setReviewSortOpen(false)
                        setReviewMoodOpen(false)
                        setReviewsExpanded((value) => !value)
                      }}
                    >
                      <span className={detailStyles.foldLabel}>
                        {reviewsExpanded ? 'Collapse' : 'Expand'}
                        <ChevronDown
                          size={17}
                          className={reviewsExpanded ? detailStyles.chevronUp : undefined}
                          aria-hidden="true"
                        />
                      </span>
                    </ShiningButton>
                  </span>
                </div>
              </div>
              <div
                id="market-shop-review-content"
                className={detailStyles.foldRegion}
                data-expanded={reviewsExpanded}
              >
                <div className={detailStyles.foldInner}>
                  {reviewData.loading ? <p role="status">Loading reviews...</p> : reviewData.error ? <div role="alert">{reviewData.error} <button type="button" onClick={reviewData.retry}>Retry</button></div> : visibleReviews.length ? <div style={{display:'grid',gap:12}}>{visibleReviews.map(review => <ReviewCard key={review.reviewId} review={review}/>)}</div> : <div className={detailStyles.reviewEmpty} role="status">{reviewData.reviews.length ? 'No reviews match the filters.' : 'No reviews yet. Reviews will appear here after a completed order is rated.'}</div>}
                </div>
              </div>
            </section>
            <section className={detailStyles.storySection} aria-label="Our Story">
              <div className={detailStyles.storyHeading}>
                <h2>Our Story</h2>
                <span className={detailStyles.foldAction}>
                  <ShiningButton
                    variant="outline"
                    showArrow={false}
                    ariaExpanded={storyExpanded}
                    ariaControls="market-shop-story-content"
                    onClick={() => setStoryExpanded((value) => !value)}
                  >
                    <span className={detailStyles.foldLabel}>
                      {storyExpanded ? 'Collapse' : 'Expand'}
                      <ChevronDown
                        size={17}
                        className={storyExpanded ? detailStyles.chevronUp : undefined}
                        aria-hidden="true"
                      />
                    </span>
                  </ShiningButton>
                </span>
              </div>
              <div
                id="market-shop-story-content"
                className={detailStyles.foldRegion}
                data-expanded={storyExpanded}
              >
                <div className={detailStyles.foldInner}>
                  <p className={detailStyles.storyContent}>
                    {shop.about?.trim() || 'This Shop has not added its story yet.'}
                  </p>
                </div>
              </div>
            </section>
          </div>
        )}
        <div className={styles.productsArea}>
          {data && (
            <>
              <div ref={start}>
                {listings.length ? (
                  <MarketListingFeed
                    isApp={isApp}
                    feedKey={shop.username}
                    items={listings.map((listing) => ({
                      id: listing.id,
                      title: listing.title,
                      customContent: (
                        <PublishedListingCard
                          listing={listing}
                          openOnMount={listing.id === openTargetId}
                        />
                      ),
                    }))}
                    pageNumber={1}
                    onChangePage={() => undefined}
                    onReturnToTop={returnToTop}
                  />
                ) : (
                  <p className={styles.empty}>No active listings right now.</p>
                )}
              </div>
              {(page > 1 || data.hasNextPage) && (
                <MarketPagination
                  page={page}
                  pageCount={page + (data.hasNextPage ? 1 : 0)}
                  unknownTotal={Boolean(data.hasNextPage)}
                  onChange={(next) => {
                    setPage(next)
                    returnToTop()
                  }}
                  onReturnToTop={returnToTop}
                />
              )}
            </>
          )}
        </div>
      </div>
    </Surface>
  )
}
