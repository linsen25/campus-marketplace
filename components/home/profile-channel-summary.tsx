import { ContentReadError } from '@/components/listings/content-state-error'
import { LoadingLine, ProfileSummaryLoading } from '@/components/ui/data-loading-skeletons'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Package, Store, ArrowUpRight } from 'lucide-react'
import { useMarketplaceSession } from '@/components/listings/marketplace-session'
import { useOwnShopProfile } from '@/hooks/use-own-shop-profile'
import { getMyListings, marketplaceRequest } from '@/lib/listings-api'
import { validateResalePreferences } from '@/lib/resale-listing-preferences'
import type { ResaleListingPreferences } from '@/lib/resale-listing-preferences'
import { getPublicReviewSummary } from '@/lib/reviews-api'
import type { ReviewSummary } from '@/types/review'
import type { FormalOrders } from '@/types/order'
import type { Listing, ListingChannel } from '@/types/listing'
import type { ShopMembership } from '@/types/shop-membership'
import { ProfileAvatar } from './profile-avatar'
import styles from './profile.module.css'

type Read<T> = { scope: string; status: 'loading' | 'ready' | 'error'; data?: T }

// Each read has its own loading/error state. Never carry another owner's data
// through a session change, or turn a failed request into a zero count.
function useProfileRead<T>(scope: string, load: () => Promise<T>, retry: number) {
  const [state, setState] = useState<Read<T>>({ scope: '', status: 'loading' })
  useEffect(() => {
    let active = true
    let serial = 0
    const run = () => {
      if (!scope) return
      const current = ++serial
      setState(previous => previous.scope === scope && previous.status === 'ready' ? previous : { scope, status: 'loading' })
      load().then(data => {
        if (active && serial === current) setState(previous => previous.scope === scope && previous.status === 'ready' && JSON.stringify(previous.data) === JSON.stringify(data) ? previous : { scope, status: 'ready', data })
      }).catch(() => {
        if (active && serial === current) setState({ scope, status: 'error' })
      })
    }
    const clear = () => { active = false; serial++; setState({ scope: '', status: 'loading' }) }
    run()
    window.addEventListener('focus', run)
    window.addEventListener('marketplace-session-ended', clear)
    return () => {
      active = false
      window.removeEventListener('focus', run)
      window.removeEventListener('marketplace-session-ended', clear)
    }
    // The scope includes every account/subject identifier used in load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, retry])
  return scope && state.scope === scope ? state : { scope, status: 'loading' as const }
}

export function completedSales(orders: FormalOrders, owner: string, channel: ListingChannel) {
  return new Set(orders.orders.filter(order => order.sellerId === owner &&
    order.lifecycle === 'completed' && order.listingProvenance?.channel === channel).map(order => order.id)).size
}

export function publishedCount(listings: Listing[], owner: string, channel: ListingChannel) {
  return new Set(listings.filter(item => item.seller.id === owner && item.listingChannel === channel && item.publishedAt).map(item => item.id)).size
}

function value<T>(read: Read<T>, render: (data: T) => ReactNode): ReactNode {
  if (read.status === 'error') return 'Unable to load'
  if (read.status !== 'ready' || read.data === undefined) return <LoadingLine label="Loading profile value" />
  return render(read.data)
}
function rating(summary: ReviewSummary) {
  return summary.reviewCount === 0 ? 'New · No reviews' :
    typeof summary.averageRating === 'number' ? `${summary.averageRating.toFixed(1)} / 5 (${summary.reviewCount})` : `${summary.reviewCount} reviews`
}
function Row({ label, children }: { label: string; children: ReactNode }) {
  return <div className={styles.profileChannelRow}><dt>{label}</dt><dd>{children}</dd></div>
}
function ShopLogo({ name, username, hasLogo }: { name: string; username: string | null; hasLogo: boolean }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [username, hasLogo])
  return <div className={styles.profileShopLogo}>{hasLogo && username && !failed ? (
    // eslint-disable-next-line @next/next/no-img-element -- Reuse the existing authorized Shop Logo endpoint.
    <img src={`/api/shop/logo-image/${encodeURIComponent(username)}`} alt={`${name} Shop Logo`} onError={() => setFailed(true)} />
  ) : <Store size={27} aria-hidden="true" />}</div>
}

export function ProfileChannelSummary({ username, avatarImage, membership, membershipStatus, freeBetaAccess, onResaleSettings, onShopSettings }: {
  username: string | null
  avatarImage?: string
  membership: ShopMembership | null
  membershipStatus: string
  freeBetaAccess: boolean
  onResaleSettings: () => void
  onShopSettings: () => void
}) {
  const { seller, loading, error: sessionError } = useMarketplaceSession()
  const owner = !loading && !sessionError ? seller?.id || '' : ''
  const own = useOwnShopProfile(Boolean(owner))
  const shop = own.status === 'ready' && own.shop?.ownerId === owner ? own.shop : null
  const [retry, setRetry] = useState(0)
  const resaleListings = useProfileRead(owner, () => getMyListings({ channel: 'resale' }), retry)
  const shopListings = useProfileRead(shop ? owner + ':' + shop.id : '', () => getMyListings({ channel: 'shop' }), retry)
  const orders = useProfileRead(owner, () => marketplaceRequest<FormalOrders>('/api/orders?workspace=sales', 'GET'), retry)
  const resaleRating = useProfileRead(owner, () => getPublicReviewSummary('resale_seller', owner), retry)
  const shopRating = useProfileRead(shop ? owner + ':' + shop.id : '', () => getPublicReviewSummary('shop', shop!.id), retry)
  const preferences = useProfileRead(owner, async () => validateResalePreferences(await marketplaceRequest<ResaleListingPreferences>(`/api/profile/resale-preferences?owner=${encodeURIComponent(owner)}`, 'GET')), retry)
  // A card is a single reveal boundary. Errors are settled states, not pending reads.
  const resaleReads = [resaleListings, orders, resaleRating, preferences]
  const shopReads = [shopListings, orders, shopRating]
  const resalePending = loading || Boolean(owner && resaleReads.some(read => read.status === 'loading'))
  const shopPending = loading || Boolean(owner && own.status === 'loading') || Boolean(shop && (membershipStatus === 'loading' || shopReads.some(read => read.status === 'loading')))
  const failed = (!resalePending && Boolean(owner) && resaleReads.some(read => read.status === 'error')) ||
    (!shopPending && Boolean(shop) && shopReads.some(read => read.status === 'error')) || own.status === 'error'
  const retryReads = () => { setRetry(n => n + 1); void own.refresh() }
  const plan = membershipStatus === 'loading' ? <LoadingLine label="Loading membership" /> : membershipStatus === 'error' || membershipStatus === 'ineligible' ? 'Unavailable' : membership?.status === 'trial' ? 'Pro Trial' : membership?.effectiveTier ? `${membership.effectiveTier === 'pro' ? 'Pro' : 'Plus'} · ${membership.status || 'Not active'}` : freeBetaAccess ? 'Free Beta' : 'No active plan'
  const listingTotal = (items: Listing[], channel: ListingChannel) => {
    const count = publishedCount(items, owner, channel)
    // Owner collection is not a total-count API. Avoid claiming an exact total at a possible row cap.
    return items.length >= 1000 ? `${count}+` : count
  }
  return <section className={styles.profileChannelGrid} aria-label="Resale and Shop overview" data-profile-channel-summary="true">
    <section className={`${styles.panel} ${styles.profileChannelCard}`} aria-label="My Resale summary">
      <header className={styles.panelHeader}><h3><Package size={21} aria-hidden="true" /> My Resale</h3></header>
      {resalePending ? <ProfileSummaryLoading label="Loading your account" /> : owner ? <>
        <div className={styles.profileChannelIdentity}><ProfileAvatar username={username || seller?.displayName || 'User'} image={avatarImage} /><div><strong>{username || seller?.displayName || 'User'}</strong><p>Personal seller</p></div></div>
        <dl className={styles.profileChannelDetails}>
          <Row label="Published listings">{value(resaleListings, data => listingTotal(data, 'resale'))}</Row>
          <Row label="Completed sales">{value(orders, data => completedSales(data, owner, 'resale'))}</Row>
          <Row label="Seller rating">{value(resaleRating, rating)}</Row>
          <Row label="Preferred fulfillment">{value(preferences, data => data.preferredFulfillment === 'DELIVERY' ? 'Delivery' : 'Meeting')}</Row>
          <Row label="Meeting area">{value(preferences, data => data.preferredFulfillment === 'DELIVERY' ? 'Not applicable' : data.meetingArea === 'ON_CAMPUS' ? 'On campus' : 'Other')}</Row>
          <Row label="Preferred payment">{value(preferences, data => data.preferredPaymentMode === 'in_person' ? 'Cash / In-person' : data.preferredPaymentMode === 'interac_etransfer' ? 'Interac e-Transfer' : 'UU Pay')}</Row>
        </dl>
      </> : <p role="status">{sessionError ? 'Unable to load your account.' : 'Sign in to view your Resale profile.'}</p>}
      <button className={styles.profileChannelLink} type="button" onClick={onResaleSettings}>Go to Resale Settings <ArrowUpRight size={17} aria-hidden="true" /></button>
    </section>
    <section className={`${styles.panel} ${styles.profileChannelCard} ${styles.profileShopCard}`} aria-label="My Shop summary">
      <header className={styles.panelHeader}><h3><Store size={21} aria-hidden="true" /> My Shop</h3></header>
      {shopPending ? <ProfileSummaryLoading label="Loading your Shop" /> : shop ? <>
        <div className={styles.profileChannelIdentity}><ShopLogo name={shop.name} username={username} hasLogo={Boolean(shop.logoPath)} /><div><strong>{shop.name}</strong><p>{shop.description}</p></div></div>
        <dl className={styles.profileChannelDetails}>
          <Row label="Membership">{plan}</Row>
          <Row label="Category">{shop.category}</Row>
          <Row label="Shop tags">{shop.tags.length ? shop.tags.join(', ') : 'None'}</Row>
          <Row label="Published products">{value(shopListings, data => listingTotal(data, 'shop'))}</Row>
          <Row label="Completed sales">{value(orders, data => completedSales(data, owner, 'shop'))}</Row>
          <Row label="Shop rating">{value(shopRating, rating)}</Row>
        </dl>
      </> : own.status === 'absent' ? <p role="status">No Shop set up yet.</p> : own.status === 'error' ? <p role="alert">Unable to load your Shop.</p> : !owner && !loading ? <p role="status">Sign in to view your Shop.</p> : <p role="alert">Unable to load your Shop.</p>}
      <button className={styles.profileChannelLink} type="button" onClick={onShopSettings}>{own.status === 'absent' ? 'Explore Shop' : 'Go to Shop Settings'} <ArrowUpRight size={17} aria-hidden="true" /></button>
    </section>
    {failed && <ContentReadError compact className={styles.profileSummaryError} title="Some information is unavailable" onRetry={retryReads} />}
  </section>
}
