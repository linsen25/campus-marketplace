import { ContentReadError } from '@/components/listings/content-state-error'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/router'
import { ChevronRight, LoaderCircle, MessageCircle, Star } from 'lucide-react'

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
import { readResaleStorefront } from '@/lib/public-seller'
import type { PublicShop, PublicShopResult } from '@/types/shop'

import styles from './shop.module.css'
import detailStyles from './shop-market-detail.module.css'
import heroStyles from './shop-storefront-preview.module.css'
import {
  ShopStorefrontBackdrop,
  ShopStorefrontHero,
} from './shop-storefront-preview'
import { useContactShop } from './use-contact-shop'
import { ReportAction } from './report-shop-action'
import { ReviewCard } from '@/components/reviews/review-card'
import { RatingStars } from '@/components/reviews/rating-stars'
import { Skeleton } from '@/components/ui/skeleton'
import { ReviewListSkeleton } from '@/components/reviews/review-loading'
import { ratingBucket, sortReviews, useShopReviews } from '@/components/reviews/use-shop-reviews'

export function ShopPage({
  embedded = false,
  revalidatePublicShop = !embedded,
  resaleSellerId,
  ...initial
}: PublicShop & { embedded?: boolean; revalidatePublicShop?: boolean; resaleSellerId?: string }) {
  const resale = Boolean(resaleSellerId)
  const router = useRouter()
  const session = useMarketplaceSession()
  const contact = useContactShop(resale ? '' : initial.shop.id || '')
  const favorite = useShopFavorite(resale ? undefined : initial.shop.id)
  const targetId =
    !resale && router.isReady &&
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
    resaleSellerId ? `resale:${resaleSellerId}:${page}` : `${initial.shop.username}:${page}`,
    (signal) =>
      resaleSellerId
        ? readResaleStorefront(resaleSellerId, page, signal)
        : !revalidatePublicShop && page === 1
          ? Promise.resolve(initialResult)
          : readPublicShop(initial.shop.username, { page, pageSize: 15 }, signal),
    !resale || page === 1 ? initialResult : undefined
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
  const reviewData = useShopReviews(resaleSellerId ?? shop.id, resale ? 'resale_seller' : 'shop')
  const visibleReviews = sortReviews(reviewData.reviews.filter(row => reviewMood === 'all' || (reviewMood === 'good' ? row.ratingUnits > 6 : row.ratingUnits <= 6)), reviewSort)
  const reviewsComplete = reviewData.summary?.reviewCount === reviewData.reviews.length && !reviewData.loading && !reviewData.error
  const fallbackImage = shop.imageUrl || shop.avatarUrl
  const shopLogoUrl = resale ? shop.avatarUrl || '' : `/api/shop/logo-image/${encodeURIComponent(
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
  const canContact = !resale && !session.loading && !ownShop && Boolean(shop.id)
  return (
    <Surface data-uu-shop-market="true" data-uu-resale-market={resale || undefined} className={embedded ? styles.embeddedSurface : styles.surface}>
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
            <ContentReadError title="Unable to load details" message={result.error} variant={resale ? 'purple' : 'green'} onRetry={result.retry} />
          )}
          {result.loading && !data && (
            <ListingSkeletonGrid
              className={gridStyles.grid}
              count={6}
            />
          )}
          {result.data?.state === 'unavailable' && (
            <p role="status">{resale ? 'This seller is temporarily unavailable.' : 'This shop is temporarily unavailable.'}</p>
          )}
          {result.data?.state === 'not_found' && (
            <p role="status">{resale ? 'Seller not found.' : 'Shop not found.'}</p>
          )}
          {data && (
            <>
              <div className={detailStyles.marketHero} data-subject={resale ? 'resale' : 'shop'}>
                <ShopStorefrontBackdrop imageUrl={shopLogoUrl} fallbackImage={fallbackImage} />
                <div className={detailStyles.marketHeroIdentity} aria-busy={reviewData.loading}>
                  {reviewData.loading ? (
                    <header className={heroStyles.hero} data-public-storefront-hero="true" data-storefront-subject={resale ? 'resale' : 'shop'} role="status" aria-label={resale ? 'Loading seller identity' : 'Loading shop identity'}>
                      <div className={heroStyles.identity} aria-hidden="true">
                        <Skeleton className={heroStyles.avatar} />
                        <div className={heroStyles.identityCopy}>
                          <Skeleton style={{ width: 180, maxWidth: '100%', height: 27 }} />
                          <Skeleton style={{ width: 96, maxWidth: '100%', height: 15 }} />
                          <Skeleton className={detailStyles.ratingLoadingInline} />
                        </div>
                      </div>
                    </header>
                  ) : <ShopStorefrontHero
                    shop={{
                      name: shop.shopName,
                      imageUrl: shopLogoUrl,
                      category: shop.category,
                      description: shop.description,
                      about: shop.about ?? null,
                      emailVerified: Boolean(shop.emailVerified),
                      // Use canonical public seller trust, not email domain or session state.
                      uwoVerified: shop.uwoVerified === true,
                      membershipTier: shop.badgeTier ?? null,
                    }}
                    imageUrl={shopLogoUrl}
                    fallbackImage={fallbackImage}
                    subjectKind={resale ? 'resale' : 'shop'}
                    verificationOwnerId={resale ? undefined : shop.sellerProfileId}
                    publicDetail
                    headingLevel="h1"
                    showFavorite={false}
                    ratingDisplay={
                      reviewData.summary ? <RatingStars rating={reviewData.summary.averageRating} count={reviewData.summary.reviewCount} emptyLabel={resale ? 'New Seller · No reviews yet' : 'New Shop · No reviews yet'} /> : <span>Reviews unavailable</span>
                    }
                  />}
                </div>
                <section className={detailStyles.marketHeroAbout} aria-label={resale ? 'About the Seller' : 'About the Shop'}>
                  <div className={detailStyles.marketAboutHeading}>
                    <h2>{resale ? 'About the Seller' : 'About the Shop'}</h2>
                    {resale && <ReportAction kind="seller" iconOnly triggerLabel="Report Seller" disabledReason={ownShop ? "You cannot report your own seller profile." : undefined} targetId={resaleSellerId ?? shop.sellerProfileId} name={shop.shopName} image={shopLogoUrl || fallbackImage} meta={[`@${shop.username}`, reviewData.summary?.averageRating != null ? `${reviewData.summary.averageRating.toFixed(1)} / 5` : ''].filter(Boolean).join(' · ')} content={shop.description} fields={{ name: `${shop.shopName} · @${shop.username}`, about: shop.description }} disabled={session.loading || ownShop}/>}
                  </div>
                  {resale && shop.sellerDetailsUnavailable ? (
                    <ContentReadError compact title="Seller introduction and verification unavailable" onRetry={result.retry} />
                  ) : <p>{shop.description || (resale ? 'No public seller introduction available.' : 'No shop introduction yet.')}</p>}
                  {shop.tags?.length ? (
                    <ul className={detailStyles.shopTags} aria-label="Shop tags">
                      {shop.tags.map((tag) => (
                        <li key={tag}>{tag}</li>
                      ))}
                    </ul>
                  ) : null}
                </section>
                {!resale && <div className={detailStyles.marketHeroActions}>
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
                    idleColor="#a3e8b1"
                    likedColor="#5cdb83"
                    pillColor="transparent"
                    className={detailStyles.shopLikeHeart}
                    label={favorite.liked ? 'Unlike Shop' : 'Like Shop'}
                    onChange={(liked) => favorite.change(liked)}
                  />
                  <div className={detailStyles.marketReportAction}>
                    <ReportAction kind="shop" iconOnly triggerLabel="Report Shop" disabledReason={ownShop ? "You cannot report your own shop." : undefined} targetId={shop.id ?? ''} name={shop.shopName} meta={[shop.category, reviewData.summary?.averageRating != null ? `${reviewData.summary.averageRating.toFixed(1)} / 5` : ''].filter(Boolean).join(' · ')} image={shopLogoUrl || fallbackImage} content={shop.description} fields={{ name: shop.shopName, description: shop.description, about: shop.about }} disabled={session.loading || ownShop} />
                  </div>
                </div>}
              </div>
              <div
                  id="market-shop-rating-distribution"
                  className={`${detailStyles.heroRatingRegion} ${detailStyles.foldRegion}`}
                  data-subject={resale ? 'resale' : 'shop'}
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
                            {reviewData.loading ? <Skeleton className={detailStyles.ratingLoadingNumber} /> : <strong>{reviewData.summary?.averageRating?.toFixed(1) ?? '—'} <small>/ 5</small></strong>}
                            {reviewData.loading ? <Skeleton className={detailStyles.ratingLoadingNote} /> : <span className={detailStyles.ratingSummaryNote}>{reviewData.summary ? (reviewData.summary.reviewCount === 0 ? 'No ratings yet' : `Based on ${reviewData.summary.reviewCount} reviews`) : 'Ratings unavailable'}</span>}
                          </div>
                        </div>
                        <div className={detailStyles.ratingSummaryCard}>
                          <ShopStorefrontBackdrop imageUrl={shopLogoUrl} fallbackImage={fallbackImage} />
                          <span className={detailStyles.ratingSummaryIcon} aria-hidden="true"><MessageCircle size={24} /></span>
                          <div>
                            <span className={detailStyles.ratingSummaryLabel}>Total Reviews</span>
                            {reviewData.loading ? <Skeleton className={detailStyles.ratingLoadingNumber} /> : <strong>{reviewData.summary?.reviewCount ?? '—'}</strong>}
                            {reviewData.loading ? <Skeleton className={detailStyles.ratingLoadingNote} /> : <span className={detailStyles.ratingSummaryNote}>{reviewData.summary ? (reviewData.summary.reviewCount === 0 ? 'No reviews yet' : resale ? 'Buyer reviews' : 'Customer reviews') : 'Reviews unavailable'}</span>}
                          </div>
                        </div>
                      </div>
                      <div className={detailStyles.ratingSummaryDistribution}>
                        <ShopStorefrontBackdrop imageUrl={shopLogoUrl} fallbackImage={fallbackImage} />
                        <div className={detailStyles.heroRatingHeading}>
                          <strong>Rating Distribution</strong>
                          {reviewData.loading ? <Skeleton className={detailStyles.ratingLoadingNote} /> : <span>{reviewsComplete ? `${reviewData.reviews.length} reviews` : '—'}</span>}
                        </div>
                        <div className={detailStyles.heroRatingBars} aria-label="Rating distribution">
                          {[5, 4, 3, 2, 1].map((stars) => (
                            <div className={detailStyles.heroRatingBar} key={stars}>
                              <span>{stars} ★</span>
                              {reviewData.loading ? <><Skeleton className={detailStyles.ratingLoadingBar}/><Skeleton className={detailStyles.ratingLoadingCount}/></> : <>
                                <progress className={detailStyles.heroRatingTrack} max={reviewData.reviews.length || 1} value={reviewsComplete ? reviewData.reviews.filter(row => ratingBucket(row) === stars).length : 0}/>
                                <span>{reviewsComplete ? reviewData.reviews.filter(row => ratingBucket(row) === stars).length : '—'}</span>
                              </>}
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
              </div>
              {contact.error && <p role="alert">{contact.error}</p>}
              {favorite.error && (
                <ContentReadError compact title="Favorite status unavailable" message={favorite.error} variant="green" onRetry={favorite.retry} />
              )}
            </>
          )}
        </div>
        {data && (
          <div className={detailStyles.marketSections} data-subject={resale ? 'resale' : 'shop'}>
            <section className={detailStyles.reviewSection} aria-label={resale ? 'Seller Reviews' : 'Shop Reviews'}>
              <div className={detailStyles.reviewHeading} data-expanded={reviewsExpanded}>
                <h2>{resale ? 'Seller Reviews' : 'Shop Reviews'}{reviewData.summary ? ` (${reviewData.summary.reviewCount})` : ''}</h2>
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
                  <button type="button" className={detailStyles.foldIcon} aria-label={`${reviewsExpanded ? 'Collapse' : 'Expand'} ${resale ? 'Seller Reviews' : 'Shop Reviews'}`} aria-expanded={reviewsExpanded} aria-controls="market-shop-review-content" onClick={() => {
                        setReviewSortOpen(false)
                        setReviewMoodOpen(false)
                        setReviewsExpanded((value) => !value)
                      }}>
                    <ChevronRight size={22} aria-hidden="true" />
                  </button>
                </div>
              </div>
              <div
                id="market-shop-review-content"
                className={detailStyles.foldRegion}
                data-expanded={reviewsExpanded}
              >
                <div className={detailStyles.foldInner}>
                  {reviewData.loading ? <ReviewListSkeleton /> : reviewData.error ? <ContentReadError title="Unable to load reviews" message={reviewData.error} variant={resale ? 'purple' : 'green'} onRetry={reviewData.retry} /> : visibleReviews.length ? <div style={{display:'grid',gap:12}}>{visibleReviews.map(review => <ReviewCard key={review.reviewId} review={review} showReplies={!resale} shopIdentity={resale ? undefined : { name:shop.shopName, image:shopLogoUrl || fallbackImage }} />)}</div> : <div className={detailStyles.reviewEmpty} role="status">{reviewData.reviews.length ? 'No reviews match the filters.' : 'No reviews yet. Reviews will appear here after a completed order is rated.'}</div>}
                </div>
              </div>
            </section>
            {!resale && <section className={detailStyles.storySection} aria-label="Our Story">
              <div className={detailStyles.storyHeading}>
                <h2>Our Story</h2>
                <button type="button" className={detailStyles.foldIcon} aria-label={`${storyExpanded ? 'Collapse' : 'Expand'} ${'Our Story'}`} aria-expanded={storyExpanded} aria-controls="market-shop-story-content" onClick={() => setStoryExpanded((value) => !value)}>
                  <ChevronRight size={22} aria-hidden="true" />
                </button>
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
            </section>}
          </div>
        )}
        <div className={styles.productsArea}>
          {data && (
            <>
              <div ref={start}>
                {listings.length ? (
                  <MarketListingFeed
                    isApp={isApp}
                    feedKey={resaleSellerId ?? shop.username}
                    items={listings.map((listing) => ({
                      id: listing.id,
                      title: listing.title,
                      customContent: (
                        <PublishedListingCard
                          listing={listing}
                          marketLayout={embedded}
                          inIdentityDetail={embedded}
                          onViewSeller={embedded && resale ? () => undefined : undefined}
                          onViewShop={embedded && !resale && listing.shop?.id === shop.id ? () => undefined : undefined}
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
