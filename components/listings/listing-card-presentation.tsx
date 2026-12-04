import { useEffect, useRef, useState } from 'react'
import { useMarketplaceSession } from '@/components/listings/marketplace-session'
import { PublicOwnerVerificationBadge } from '@/components/shops/public-identity-badge'
import { X } from 'lucide-react'
import { RatingStars } from '@/components/reviews/rating-stars'
import { ShopProBadge } from '@/components/shops/shop-pro-badge'
import { UserAvatar } from '@/components/ui/user-avatar'
import { Skeleton } from '@/components/ui/skeleton'
import { FadingDialog } from '@/components/ui/fading-dialog'
import { ImageSlider } from '@/components/velora/image-slider'
import { publicSellerIdentifierPattern } from '@/lib/public-seller'
import { readPublicShop } from '@/lib/public-shop-api'
import { getPublicReviews, subscribeReviewChanges } from '@/lib/reviews-api'
import type { Listing } from '@/types/listing'
import type { ReviewSummary } from '@/types/review'
import type { ShopPreview } from '@/types/shop'

import PulseHeart from '@/components/react-bits/pulse-heart'
import expandable from '@/components/velora/expandable-card.module.css'
import { listingConditions } from '@/lib/listing-metadata'
import type { ListingCondition } from '@/types/listing'
import { formatListingPrice } from '@/utils/format-listing-price'

import { ListingMedia } from './listing-media'
import styles from './published-listing-card.module.css'

export const listingCardRadius = 16

type Summary = {
  price: number
  title: string
  condition?: ListingCondition
  category: string
}

/** Shared markup and styles; no session, Favorite API, analytics or Listing reads. */
export function ListingCardSummary({ listing }: { listing: Summary }) {
  const condition = listingConditions.find(
    (item) => item.value === listing.condition
  )?.label
  const metadata = [condition, listing.category]
    .filter(Boolean)
    .join(' \u00b7 ')
  return (
    <span className={styles.summary}>
      <span className={styles.price}>
        {listing.price === 0 ? 'Free' : formatListingPrice(listing.price)}
      </span>
      <span className={styles.title}>{listing.title}</span>
      {metadata && <span className={styles.meta}>{metadata}</span>}
    </span>
  )
}

export function ListingFavoriteControl({
  liked,
  disabled = false,
  onChange,
}: {
  liked: boolean
  disabled?: boolean
  onChange: (liked: boolean) => void
}) {
  return (
    <PulseHeart
      appearance="image-overlay"
      liked={liked}
      disabled={disabled}
      showCount={false}
      size={26}
      corner={22}
      idleColor="#b9a9c5"
      likedColor="#d97991"
      pillColor="transparent"
      className={styles.heart}
      label={liked ? 'Remove from favorites' : 'Add to favorites'}
      onChange={onChange}
    />
  )
}

/** Static consumer of the real collapsed presentation. The caller owns demo state. */
export function ListingCardPreview({
  listing,
  favorite,
  onFavorite,
}: {
  listing: Summary & { photoUrls: readonly string[] }
  favorite: boolean
  onFavorite: (liked: boolean) => void
}) {
  return (
    <article
      className={styles.shell}
      data-listing-card-preview="true"
      aria-label={listing.title}
    >
      <div
        className={`${expandable.trigger} ${styles.card}`}
        style={{ cursor: 'default', borderRadius: listingCardRadius }}
      >
        <span
          className={expandable.media}
          style={{ borderRadius: listingCardRadius }}
        >
          <ListingMedia
            images={listing.photoUrls.slice(0, 1)}
            alt={listing.title}
          />
        </span>
        <span className={expandable.price}>
          <ListingCardSummary listing={listing} />
        </span>
      </div>
      <div className={styles.favorite}>
        <ListingFavoriteControl liked={favorite} onChange={onFavorite} />
      </div>
    </article>
  )
}

// Authenticated projections only. Share in-flight reads for the same actor and subject.
type Identity = { avatar?: string; shop?: ShopPreview; summary?: ReviewSummary; profileError: boolean; ratingError: boolean }
const identityCache = new Map<string, { at: number; pending: boolean; promise: Promise<Identity> }>()
let identityActor = ''
function bindIdentityActor(actor: string) {
  if (identityActor !== actor) {
    identityCache.clear()
    identityActor = actor
  }
}
function readIdentity(listing: Listing, key: string, refresh: boolean) {
  const cached = identityCache.get(key)
  if (cached && (cached.pending || Date.now() - cached.at < (refresh ? 800 : 30000))) return cached.promise
  const shop = listing.listingChannel === 'shop'
  const subject = shop ? listing.shop?.id : listing.seller.id
  const profile = async (): Promise<Pick<Identity, 'avatar' | 'shop'>> => {
    if (shop) {
      if (!listing.shop) throw new Error('Public Shop identity unavailable')
      const result = await readPublicShop(listing.shop.username, { page: 1, pageSize: 1 })
      if (result.state !== 'available' || result.shop.id !== listing.shop.id || result.shop.sellerProfileId !== listing.seller.id)
        throw new Error('Public Shop identity mismatch')
      return { shop: result.shop, avatar: `/api/shop/logo-image/${encodeURIComponent(result.shop.username)}` }
    }
    if (!publicSellerIdentifierPattern.test(listing.seller.id)) throw new Error('Invalid seller identity')
    const response = await fetch(`/api/reviews/seller-avatar?id=${encodeURIComponent(listing.seller.id)}`, { cache: 'no-store', credentials: 'same-origin' })
    if (!response.ok) throw new Error('Seller profile unavailable')
    const result: { sellerId: string; avatarUrl: string | null } = await response.json()
    if (result.sellerId !== listing.seller.id.toLowerCase()) throw new Error('Seller identity mismatch')
    return { avatar: result.avatarUrl ?? undefined }
  }
  const promise = Promise.allSettled([
    profile(),
    subject ? getPublicReviews({ subjectType: shop ? 'shop' : 'resale_seller', subjectId: subject, limit: 1 }).then(result => result.summary) : Promise.reject(new Error('No public subject')),
  ] as const).then(([identity, rating]): Identity => {
    const summary = rating.status === 'fulfilled' && rating.value.subjectId === subject && rating.value.subjectType === (shop ? 'shop' : 'resale_seller') ? rating.value : undefined
    return {
      ...(identity.status === 'fulfilled' ? identity.value : {}),
      summary, profileError: identity.status === 'rejected', ratingError: !summary,
    }
  })
  if (identityCache.size >= 300) {
    const first = identityCache.keys().next().value
    if (first !== undefined) identityCache.delete(first)
  }
  const entry = { at: Date.now(), pending: true, promise }
  identityCache.set(key, entry)
  void promise.then(() => { entry.pending = false; entry.at = Date.now() })
  return promise
}
export function useListingIdentity(listing: Listing, enabled: boolean) {
  const actor = useMarketplaceSession().seller?.id ?? ''
  const key = JSON.stringify([actor, listing.listingChannel, listing.seller.id, listing.shop?.id ?? "", listing.shop?.username ?? ""])
  const listingRef = useRef(listing)
  listingRef.current = listing
  const [result, setResult] = useState<{ key: string; value: Identity }>()
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    if (!enabled) return undefined
    return subscribeReviewChanges(() => setRevision(n => n + 1))
  }, [enabled])
  useEffect(() => {
    bindIdentityActor(actor)
    setResult(previous => actor && previous?.key === key ? previous : undefined)
    if (!enabled || !actor) return undefined
    let live = true
    const clear = () => { live = false; identityCache.clear(); setResult(undefined) }
    window.addEventListener('marketplace-session-signout-confirmed', clear)
    void readIdentity(listingRef.current, key, revision > 0).then(value => {
      if (live) setResult({ key, value })
    })
    return () => { live = false; window.removeEventListener('marketplace-session-signout-confirmed', clear) }
  }, [enabled, actor, key, revision])
  return { data: actor && result?.key === key ? result.value : undefined, retry: () => { identityCache.delete(key); setRevision(n => n + 1) } }
}
export function ListingIdentityPresentation({ listing, identity, expanded = false }: { listing: Listing; identity?: Identity; expanded?: boolean }) {
  const shop = listing.listingChannel === 'shop'
  // Identity requests already settle together; do not expose a partial name/avatar/rating.
  if (!identity) return (
    <div className={styles.identityContent} role="status" aria-label={shop ? 'Loading shop identity' : 'Loading seller identity'}>
      <Skeleton className={styles.identityAvatar} aria-hidden="true" />
      <div className={styles.identityText} aria-hidden="true">
        <Skeleton className={styles.identityNameSkeleton} />
        {!expanded && <Skeleton className={styles.identityRatingSkeleton} />}
      </div>
    </div>
  )
  const name = shop ? identity?.shop?.shopName ?? listing.shop?.shopName ?? 'Shop information unavailable' : listing.seller.displayName
  return (
    <div className={styles.identityContent}>
      <div className={styles.identityAvatar} data-shop={shop || undefined}>
        <UserAvatar username={name} userId={listing.seller.id} image={identity?.avatar} />
      </div>
      {expanded ? (
        <div className={styles.identityText}>
          <div className={styles.expandedIdentityName}>
            <strong title={name}>{name}</strong>
            {shop && identity.shop?.badgeTier && <ShopProBadge tier={identity.shop.badgeTier} />}
            <PublicOwnerVerificationBadge ownerId={listing.seller.id} emailVerified={shop ? identity.shop?.emailVerified : undefined} uwoVerified={shop ? identity.shop?.uwoVerified : listing.seller.uwoEmailVerified}/>
          </div>
        </div>
      ) : <div className={styles.identityText}>
        <strong title={name}>{name}</strong>
        <div className={styles.identityRating}>
          {identity?.summary ? <RatingStars compact rating={identity.summary.averageRating} count={identity.summary.reviewCount} /> : <span title="Rating unavailable">Unavailable</span>}
        </div>
      </div>}
    </div>
  )
}

// Fixed groups of four: the track moves, never the individual grid geometry.
export function ListingThumbnailStrip({ images, activeIndex, onSelect, onGroup, onPreview, mobile = false }: {
  images: readonly string[]; activeIndex: number; onSelect: (index: number) => void; onGroup: (index: number) => void; onPreview: (index: number) => void; mobile?: boolean
}) {
  const groups = Math.max(1, Math.ceil(images.length / 4))
  const group = Math.min(groups - 1, Math.floor(activeIndex / 4))
  const start = useRef<{ x: number; y: number } | null>(null)
  const suppress = useRef(false)
  return (
    <div className={mobile ? styles.mobileThumbnails : styles.desktopThumbnails} data-listing-thumbnails={mobile ? 'mobile' : 'desktop'}>
      <div className={styles.thumbnailViewport}
        onTouchStart={event => { suppress.current = false; start.current = { x: event.touches[0].clientX, y: event.touches[0].clientY } }}
        onTouchCancel={() => { start.current = null }}
        onTouchEnd={event => {
          const origin = start.current; start.current = null
          if (!origin) return
          const dx = event.changedTouches[0].clientX - origin.x, dy = event.changedTouches[0].clientY - origin.y
          if (Math.abs(dx) < 36 || Math.abs(dx) <= Math.abs(dy)) return
          suppress.current = true
          const next = Math.min(groups - 1, Math.max(0, group + (dx < 0 ? 1 : -1)))
          if (next !== group) onGroup(next * 4)
        }}>
        <div className={styles.thumbnailTrack} style={{ transform: `translateX(-${group * 100}%)` }}>
          {Array.from({ length: groups }, (_, page) => (
            <div key={page} className={styles.thumbnailPage} aria-hidden={page !== group || undefined}>
              {Array.from({ length: 4 }, (_, slot) => {
                const index = page * 4 + slot
                return images[index] ? (
                  <button type="button" key={slot} tabIndex={page === group ? 0 : -1} className={styles.thumbnail} aria-label={`Open product photo ${index + 1}`} aria-haspopup="dialog" aria-current={index === activeIndex || undefined} onClick={() => {
                    if (suppress.current) { suppress.current = false; return }
                    onSelect(index); onPreview(index)
                  }}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- Existing immutable public listing photo URLs. */}
                    <img src={images[index]} alt="" loading="lazy" draggable={false} />
                  </button>
                ) : <span key={slot} className={styles.thumbnail} aria-hidden="true" />
              })}
            </div>
          ))}
        </div>
      </div>
      {groups > 1 && <div className={styles.thumbnailPages}>{Array.from({ length: groups }, (_, page) => (
        <button key={page} type="button" aria-label={`Photo group ${page + 1} of ${groups}`} aria-current={page === group || undefined} onClick={() => onGroup(page * 4)}><span /></button>
      ))}</div>}
    </div>
  )
}

/** Reuse the native FadingDialog and controlled Velora ImageSlider. */
export function ListingPhotoPreview({ images, title, index, onIndexChange, onClose, shop = false }: { images: string[]; title: string; index: number; onIndexChange: (index: number) => void; onClose: () => void; shop?: boolean }) {
  return (
    <FadingDialog className={`${styles.photoViewer} ${styles.marketProductOverlay} ${shop ? styles.shopProductOverlay : ""}`} aria-label="Product photos" onRequestClose={onClose} focusAtTop
      onKeyDownCapture={event => {
        if (images.length < 2) return
        // The slider handles its own focused controls; dialog/header focus needs
        // the same navigation without allowing the outer detail to receive it.
        if ((event.target as HTMLElement).closest('[data-slot="image-slider"]')) return
        const next = event.key === 'ArrowLeft' ? (index - 1 + images.length) % images.length
          : event.key === 'ArrowRight' ? (index + 1) % images.length
          : event.key === 'Home' ? 0 : event.key === 'End' ? images.length - 1 : null
        if (next === null) return
        event.preventDefault(); event.stopPropagation(); onIndexChange(next)
      }}>
      <div className={styles.photoViewerHeader}><span>{index + 1} / {images.length}</span><button type="button" className={styles.detailClose} aria-label="Close photo preview" onClick={onClose}><X size={22} /></button></div>
      <div className={styles.photoViewerMedia}><ImageSlider images={images.map(src => ({ src, alt: title }))} autoplay={false} playbackControls={false} scrim={false} activeIndex={index} onIndexChange={onIndexChange} zoomable label={`${title} photos`} /></div>
    </FadingDialog>
  )
}
