import { ContentReadError } from '@/components/listings/content-state-error'
import { X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ComponentProps, ReactNode, CSSProperties } from 'react'

import ShiningButton from '@/components/animata/button/shining-button'
import { useAuthModal } from '@/components/auth/auth-modal'
import { ExpandableCard } from '@/components/velora/expandable-card'
import { favoriteState, setFavorite } from '@/lib/favorites-api'
import { listingConditions } from '@/lib/listing-metadata'
import { recordMarketplaceView } from '@/lib/record-marketplace-view'
import { publicSellerIdentifierPattern } from '@/lib/public-seller'
import type { Listing } from '@/types/listing'
import { formatListingPrice } from '@/utils/format-listing-price'

import detailStyles from './homepage-listing-demo.module.css'
import actionStyles from './listing-action-availability.module.css'
import {
  ListingCardSummary,
  ListingIdentityPresentation,
  ListingPhotoPreview,
  ListingThumbnailStrip,
  useListingIdentity,
  ListingFavoriteControl,
  listingCardRadius,
} from './listing-card-presentation'
import { ListingMedia } from './listing-media'
import { useMarketplaceSession } from './marketplace-session'
import styles from './published-listing-card.module.css'
import { PublishedListingDetails } from './published-listing-details'
import { ReportAction } from '@/components/shops/report-shop-action'
import { useListingOfferContext } from './use-listing-offer-context'
import { useMessageSeller } from './use-message-seller'

export function ListingDetails({ listing }: { listing: Listing }) {
  return (
    <div className={detailStyles.details}>
      {listing.meetingLocation?.label && (
        <p>Meeting location: {listing.meetingLocation.label}</p>
      )}
      {listing.preferredFulfillment === 'DELIVERY' && (
        <p>
          Estimated delivery fee:{' '}
          {formatListingPrice(listing.estimatedDeliveryFeeCents ?? 0)}
        </p>
      )}
      <h4>Seller</h4>
      <p>
        {listing.seller.displayName || 'You'}
        {listing.seller.uwoEmailVerified && (
          <small aria-label="UWO Email Verified"> · UWO verified</small>
        )}
      </p>
      <dl className={detailStyles.metadata}>
        <dt>Condition</dt>
        <dd>
          {listingConditions.find((item) => item.value === listing.condition)
            ?.label || 'Not specified'}
        </dd>
        <dt>Category</dt>
        <dd>{listing.category || 'Choose a category'}</dd>
        <dt>Subcategory</dt>
        <dd>{listing.subcategory || 'Choose a subcategory'}</dd>
      </dl>
      <h4>Description</h4>
      <p className={detailStyles.description}>
        {listing.description || 'Add a description'}
      </p>
    </div>
  )
}

/** One accepted Market card for public browsing, Favorites, and seller history. */
export function PublishedListingCard({
  listing,
  owner = false,
  initiallyFavorited = false,
  favoriteDisabled = false,
  onUnfavorite,
  onOverlayActiveChange,
  onIntentionalOpen,
  openOnMount = false,
  onGoToShop,
  onViewSeller,
  onViewShop,
  marketLayout = false,
  inIdentityDetail = false,
  overlayClassName,
  overlayStyle,
}: {
  listing: Listing
  owner?: boolean
  initiallyFavorited?: boolean
  /** Demo-only callers retain the marketplace card without allowing writes. */
  favoriteDisabled?: boolean
  onUnfavorite?: (id: string) => void
  onOverlayActiveChange?: (active: boolean) => void
  onIntentionalOpen?: () => void
  openOnMount?: boolean
  /** Shop Favorites detail action only; normal Market cards remain unchanged. */
  onGoToShop?: () => void
  onViewSeller?: () => void
  onViewShop?: () => void
  /** Public Market only; legacy owner and Favorites actions stay unchanged. */
  marketLayout?: boolean
  inIdentityDetail?: boolean
  overlayClassName?: string
  overlayStyle?: React.CSSProperties
}) {
  const { seller } = useMarketplaceSession()
  const own = owner || seller?.id === listing.seller.id
  const { openAuth } = useAuthModal()
  const [favorite, setFavorited] = useState(initiallyFavorited)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [overlayActive, setOverlayActive] = useState(false)
  const [activePhoto, setActivePhoto] = useState(0)
  const [previewPhoto, setPreviewPhoto] = useState(false)
  const afterClose = useRef<(() => void) | null>(null)
  const identity = useListingIdentity(listing, marketLayout)
  const shop = listing.listingChannel === 'shop'
  const viewIdentity = shop
    ? listing.shop && onViewShop ? onViewShop : undefined
    : publicSellerIdentifierPattern.test(listing.seller.id) ? onViewSeller : undefined
  const photoIndex = Math.min(activePhoto, Math.max(0, listing.photoUrls.length - 1))
  const saving = useRef(false)
  const favoriteVersion = useRef(0)
  const overlayListener = useRef(onOverlayActiveChange)
  overlayListener.current = onOverlayActiveChange
  // Keep the dialog's lock/focus effect stable across Favorite and parent renders.
  const overlayChanged = useCallback((active: boolean) => {
    setOverlayActive(active)
    overlayListener.current?.(active)
    if (!active) {
      setPreviewPhoto(false)
      setActivePhoto(0)
      const navigate = afterClose.current
      afterClose.current = null
      navigate?.()
    }
  }, [])
  const messaging = useMessageSeller(listing.id)
  const canFavorite = !own
  // The server remains authoritative for availability, inventory reservation,
  // and self-trade. Both Resale and Shop listings use the established
  // listing-scoped conversation/offer flow.
  const canInteract = !own
  const offerContext = useListingOfferContext(
    listing.id,
    listing.seller.id,
    true
  )
  useEffect(() => {
    if (!seller || !canFavorite || initiallyFavorited) return undefined
    let active = true
    const version = favoriteVersion.current
    favoriteState(listing.id)
      .then((result) => {
        if (active && version === favoriteVersion.current)
          setFavorited(result.favorited)
      })
      .catch(() => {
        if (active && version === favoriteVersion.current)
          setError('Favorites unavailable. Try again.')
      })
    return () => {
      active = false
    }
  }, [listing.id, seller, canFavorite, initiallyFavorited])
  async function toggle(liked: boolean) {
    if (saving.current) return
    if (!seller) {
      openAuth({ mode: 'signin', intent: 'login' })
      return
    }
    saving.current = true
    favoriteVersion.current += 1
    setBusy(true)
    setError('')
    try {
      const result = await setFavorite(listing.id, liked)
      setFavorited(result.favorited)
      if (!result.favorited) onUnfavorite?.(listing.id)
      window.dispatchEvent(new Event('marketplace-listings-changed'))
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : 'Unable to update favorites.'
      )
    } finally {
      saving.current = false
      setBusy(false)
    }
  }
  const favoriteControl =
    canFavorite && listing.status === 'available' ? (
      <ListingFavoriteControl
        liked={favorite}
        disabled={busy || favoriteDisabled}
        onChange={(liked) => toggle(liked)}
      />
    ) : undefined
  const reportControl = (!own || marketLayout) && !favoriteDisabled ? (
    <ReportAction kind="product" iconOnly disabled={own || listing.status !== 'available'} disabledReason={own ? 'You cannot report your own product.' : listing.status !== 'available' ? 'This product is not currently available for reporting.' : undefined} triggerLabel={listing.listingChannel === "shop" ? "Report Shop Product" : "Report Resale Product"} targetId={listing.id} name={listing.title} meta={`${listing.price === 0 ? 'Free' : formatListingPrice(listing.price)} · ${listing.shop?.shopName || listing.seller.displayName}`} image={listing.photoUrls[0]} content={listing.description} fields={{ title: listing.title, description: listing.description, misleading: `${formatListingPrice(listing.price)} · ${listing.condition ?? "Condition not specified"}` }} photos={listing.photoUrls}/>
  ) : undefined
  return renderPublishedListingCard({
    listing, marketLayout, openOnMount, viewIdentity, inIdentityDetail,
    overlayClassName, overlayStyle, onGoToShop, onViewSeller, afterClose,
    identity: identity.data, retryIdentity: identity.retry, favoriteControl, reportControl,
    canInteract, messaging, offerContext, signedIn: Boolean(seller), error,
    overlayActive, photoIndex, previewPhoto, setActivePhoto, setPreviewPhoto, overlayChanged,
    onIntentionalOpen: own ? undefined : () => {
      if (seller) recordMarketplaceView(listing.id)
      onIntentionalOpen?.()
    },
  })
}

/** Single Market card rendering path. Live and local Welcome controllers supply
 * their own data/actions. No session, review fetching or mutation hooks here. */
export function renderPublishedListingCard({
  listing, marketLayout, openOnMount = false, viewIdentity, inIdentityDetail = false,
  overlayClassName, overlayStyle, onGoToShop, onViewSeller, afterClose,
  identity, retryIdentity, favoriteControl, reportControl,
  canInteract, messaging, offerContext, signedIn, error = '',
  overlayActive, photoIndex, previewPhoto, setActivePhoto, setPreviewPhoto, overlayChanged,
  onIntentionalOpen, demo = false, opaqueMediaEntrance = false, localNotice,
}: {
  listing: Listing
  marketLayout: boolean
  openOnMount?: boolean
  viewIdentity?: () => void
  inIdentityDetail?: boolean
  overlayClassName?: string
  overlayStyle?: CSSProperties
  onGoToShop?: () => void
  onViewSeller?: () => void
  afterClose: { current: (() => void) | null }
  identity?: ComponentProps<typeof ListingIdentityPresentation>['identity']
  retryIdentity?: () => void
  favoriteControl?: ReactNode
  reportControl?: ReactNode
  canInteract: boolean
  messaging: Pick<ReturnType<typeof useMessageSeller>, 'busy' | 'contact' | 'error'>
  offerContext: Pick<ReturnType<typeof useListingOfferContext>, 'enabled' | 'busy' | 'disabled' | 'label' | 'open' | 'reason' | 'error'>
  signedIn: boolean
  error?: string
  overlayActive: boolean
  photoIndex: number
  previewPhoto: boolean
  setActivePhoto: (index: number) => void
  setPreviewPhoto: (active: boolean) => void
  overlayChanged: (active: boolean) => void
  onIntentionalOpen?: () => void
  demo?: boolean
  opaqueMediaEntrance?: boolean
  localNotice?: ReactNode
}) {
  const shop = listing.listingChannel === 'shop'
  const variant = shop ? (marketLayout ? 'green' : 'white') : 'purple'
  const thumbnails = (mobile = false) => <ListingThumbnailStrip images={listing.photoUrls} activeIndex={photoIndex} onSelect={setActivePhoto} onGroup={setActivePhoto} onPreview={index => { setActivePhoto(index); setPreviewPhoto(true) }} mobile={mobile} />
  return (
    <div className={styles.shell} data-published-listing={demo ? undefined : listing.id} data-demo-listing={demo ? listing.id : undefined} data-product-card-channel={marketLayout ? listing.listingChannel : undefined}>
      <ExpandableCard
        openOnMount={openOnMount}
        className={styles.card}
        marketLayout={marketLayout}
        opaqueMediaEntrance={opaqueMediaEntrance}
        expandedMediaBelow={marketLayout ? thumbnails() : undefined}
        renderTopAction={(close) => marketLayout ? (
          <div className={styles.productHeader} data-product-channel={listing.listingChannel}>
            <ListingIdentityPresentation listing={listing} identity={identity} expanded />
            <div className={styles.identityHeaderActions}>
              {reportControl}
              {viewIdentity && <ShiningButton variant={variant} size="compact" widthMode="intrinsic" onClick={() => { afterClose.current = viewIdentity; close() }}>{shop ? 'View Shop' : 'View Seller'}</ShiningButton>}
              {favoriteControl}
              <button type="button" className={styles.detailClose} aria-label="Close product details" onClick={close}><X size={22} aria-hidden={true} /></button>
            </div>
            {identity?.profileError && <ContentReadError compact className={styles.identityError} title="Some public identity information is unavailable" variant={shop ? 'green' : 'purple'} onRetry={retryIdentity ?? (() => {})} />}
          </div>
        ) : (
          <button
            type="button"
            className={styles.detailClose}
            aria-label="Close product details"
            onClick={close}
          >
            <X size={22} aria-hidden={true} />
          </button>
        )}
        hideActions={!marketLayout && !canInteract && !onGoToShop}
        renderCloseAction={() =>
          (canInteract || marketLayout) ? (
            <ShiningButton
              variant={variant}
              desktopAppearance={true}
              widthMode={marketLayout ? 'full' : undefined}
              showArrow={false}
              disabled={!canInteract || messaging.busy}
              loading={canInteract && messaging.busy}
              onClick={() => { if (canInteract) void messaging.contact() }}
            >
              Contact Seller
            </ShiningButton>
          ) : null
        }
        visualRadius={listingCardRadius}
        collapsedContent={<ListingCardSummary listing={listing} />}
        title={listing.price === 0 ? 'Free' : formatListingPrice(listing.price)}
        expandedTitle={listing.title}
        expandedEyebrow={
          <span className={styles.expandedPriceRow}>
            <span className={styles.expandedPriceValue}>
              {listing.price === 0 ? 'Free' : formatListingPrice(listing.price)}
            </span>
            {!marketLayout && (favoriteControl || reportControl) && (
              <span className={styles.expandedFavorite}>{favoriteControl}{reportControl}</span>
            )}
          </span>
        }
        media={
          <ListingMedia
            images={listing.photoUrls.slice(0, 1)}
            alt={listing.title}
          />
        }
        expandedMedia={
          marketLayout ? (
            <>
              <div className={styles.desktopMainPhoto}><ListingMedia images={listing.photoUrls} alt={listing.title} activeIndex={photoIndex} onIndexChange={setActivePhoto} /></div>
              {thumbnails(true)}
            </>
          ) : <ListingMedia images={listing.photoUrls} alt={listing.title} />
        }
        overlayClassName={[styles.expandedOverlay, marketLayout ? styles.marketProductOverlay : undefined, marketLayout && shop ? styles.shopProductOverlay : undefined, overlayClassName]
          .filter(Boolean)
          .join(' ')}
        overlayStyle={overlayStyle}
        primaryAction={
          onGoToShop ? (
            <ShiningButton
              variant={variant}
              desktopAppearance={true}
              showArrow={false}
              onClick={onGoToShop}
            >
              View in Shop
            </ShiningButton>
          ) : (marketLayout || (canInteract && offerContext.enabled)) ? (
            <div className={actionStyles.offerAction} data-market-offer-action={marketLayout || undefined}>
              <ShiningButton
                variant={variant}
                desktopAppearance={true}
                widthMode={marketLayout ? 'full' : undefined}
                showArrow={false}
                disabled={!canInteract || !offerContext.enabled || offerContext.busy || offerContext.disabled}
                loading={canInteract && offerContext.enabled && offerContext.busy}
                onClick={() => { if (canInteract && offerContext.enabled && !offerContext.disabled && !offerContext.busy) void offerContext.open() }}
              >
                {!canInteract || !offerContext.enabled || offerContext.label === 'Make Offer'
                  ? 'Make New Offer'
                  : offerContext.label}
              </ShiningButton>
              {marketLayout && !canInteract ? null : marketLayout && !offerContext.enabled ? (
                <p className={actionStyles.reason}>{signedIn ? 'Offers unavailable.' : 'Sign in to make an offer.'}</p>
              ) : offerContext.reason && (
                <p className={actionStyles.reason}>{offerContext.reason}</p>
              )}
            </div>
          ) : undefined
        }
        onOverlayActiveChange={overlayChanged}
        onIntentionalOpen={onIntentionalOpen}
      >
        <PublishedListingDetails listing={listing} onViewSeller={onViewSeller} marketLayout={marketLayout} />
        {marketLayout && previewPhoto && listing.photoUrls.length > 0 && <ListingPhotoPreview images={listing.photoUrls} title={listing.title} index={photoIndex} onIndexChange={setActivePhoto} onClose={() => setPreviewPhoto(false)} shop={shop} />}
        {messaging.error && <p role="alert">{messaging.error}</p>}
        {offerContext.error && <p role="alert">{offerContext.error}</p>}
        {error && <p role="alert">{error}</p>}
        {localNotice}
      </ExpandableCard>
      {marketLayout && (viewIdentity && !inIdentityDetail ? (
        <button type="button" className={styles.identityFooter} aria-label={shop ? 'View Shop' : 'View Seller'} onClick={viewIdentity} style={{ visibility: overlayActive ? 'hidden' : undefined }}>
          <ListingIdentityPresentation listing={listing} identity={identity} />
        </button>
      ) : <div className={styles.identityFooter} style={{ visibility: overlayActive ? 'hidden' : undefined }}><ListingIdentityPresentation listing={listing} identity={identity} /></div>)}
      {!overlayActive && favoriteControl && (
        <div className={styles.favorite}>{favoriteControl}</div>
      )}
      {!overlayActive && error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
