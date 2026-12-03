import {
  CalendarDays,
  Check,
  CheckCircle2,
  MailCheck,
  Package,
  ShoppingBag,
  Sparkles,
  Star,
} from 'lucide-react'

import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'

import ShiningButton from '@/components/animata/button/shining-button'
import PulseHeart from '@/components/react-bits/pulse-heart'

import { ShopProBadge } from './shop-pro-badge'
import { PublicIdentityBadge, PublicOwnerVerificationBadge } from './public-identity-badge'
import styles from './shop-storefront-preview.module.css'

export type ShopStorefrontPreviewData = {
  name: string
  category: string
  description: string
  about: string | null
  imageUrl: string
  emailVerified: boolean
  uwoVerified: boolean
  membershipTier: 'plus' | 'pro' | null
}

/**
 * The public Shop detail supplies the same verified presentation data as the
 * setup preview.  Interaction authority stays with its caller.
 */
export type ShopStorefrontDisplayData = ShopStorefrontPreviewData & {
  productCount?: number
  productsApproximate?: boolean
}

export function ShopStorefrontHero({
  shop,
  imageUrl,
  fallbackImage,
  favorite,
  headingLevel = 'h4',
  showFavorite = true,
  ratingDisplay,
  subjectKind = 'shop',
  publicDetail = false,
  verificationOwnerId,
}: {
  shop: ShopStorefrontDisplayData
  imageUrl: string
  fallbackImage?: string
  favorite?: {
    liked: boolean
    disabled: boolean
    label: string
    onChange: (liked: boolean) => void
  }
  headingLevel?: 'h1' | 'h4'
  showFavorite?: boolean
  ratingDisplay?: ReactNode
  subjectKind?: 'shop' | 'resale'
  publicDetail?: boolean
  verificationOwnerId?: string
}) {
  const [imageFailed, setImageFailed] = useState(false)
  useEffect(() => setImageFailed(false), [imageUrl, fallbackImage])
  const [fallbackFailed, setFallbackFailed] = useState(false)
  const [defaultFailed, setDefaultFailed] = useState(false)
  useEffect(() => { setFallbackFailed(false); setDefaultFailed(false) }, [imageUrl, fallbackImage])
  const secondaryImage = fallbackImage && fallbackImage !== imageUrl ? fallbackImage : undefined
  const visibleImage = (imageFailed || !imageUrl ? (fallbackFailed ? undefined : secondaryImage) : imageUrl)
    || (subjectKind === 'resale' && !defaultFailed ? '/static/images/default-avatar.png' : undefined)
  const Heading = headingLevel
  const badges = (<>
            {shop.uwoVerified && (
              <span className={styles.trustUwo}>
                <Check size={13} aria-hidden="true" />
                UWO Verified
              </span>
            )}
            {shop.emailVerified && (
              <span className={styles.trustEmail}>
                <MailCheck size={13} aria-hidden="true" />
                Email Verified
              </span>
            )}
            {shop.membershipTier && <ShopProBadge tier={shop.membershipTier} />}
  </>)
  return (
    <header className={styles.hero} data-public-storefront-hero={publicDetail || undefined} data-storefront-subject={publicDetail ? subjectKind : undefined}>
      <div className={styles.identity}>
        {visibleImage ? (
          // eslint-disable-next-line @next/next/no-img-element -- The caller supplies either a local preview URL or the controlled Shop logo endpoint.
          <img
            className={styles.avatar}
            src={visibleImage}
            alt={`${shop.name} ${subjectKind === 'resale' ? 'Profile Image' : 'Shop Image'}`}
            onError={() => { if (visibleImage === "/static/images/default-avatar.png") setDefaultFailed(true); else if (visibleImage === imageUrl) setImageFailed(true); else setFallbackFailed(true) }}
          />
        ) : (
          <div className={styles.avatar} aria-hidden="true">
            {shop.name.slice(0, 1).toUpperCase()}
          </div>
        )}
        <div className={styles.identityCopy}>
          <div className={styles.nameLine}>
            <Heading>{shop.name}</Heading>
            {publicDetail ? <>
              {subjectKind === 'shop' && shop.membershipTier && <ShopProBadge tier={shop.membershipTier} />}
              {verificationOwnerId ? <PublicOwnerVerificationBadge ownerId={verificationOwnerId} emailVerified={shop.emailVerified} uwoVerified={shop.uwoVerified}/> : <PublicIdentityBadge emailVerified={shop.emailVerified} uwoVerified={shop.uwoVerified}/>}
            </> : badges}
          </div>
          <p>{shop.category}</p>
          {ratingDisplay ?? (
            <span className={styles.rating} aria-label="New shop with no reviews">
              <strong>New Shop</strong>
              <small>· No reviews yet</small>
            </span>
          )}
        </div>
      </div>
      {showFavorite && (
      <PulseHeart
        appearance="image-overlay"
        liked={favorite?.liked ?? false}
        disabled={favorite?.disabled ?? false}
        onChange={favorite?.onChange ?? noPreviewAction}
        showCount={false}
        size={26}
        corner={24}
        idleColor="#4d574d"
        likedColor="#d97991"
        pillColor="transparent"
        label={favorite?.label ?? 'Preview favorite (visual only)'}
        className={styles.favorite}
      />
      )}
    </header>
  )
}

export function ShopStorefrontSummary({
  shop,
}: {
  shop: ShopStorefrontDisplayData
}) {
  const productCount = shop.productCount ?? 0
  return (
    <div className={styles.content}>
      <div className={styles.stats} aria-label="Shop statistics">
        <div>
          <strong><Star size={18} fill="currentColor" aria-hidden="true" /> New</strong>
          <span>Rating</span>
        </div>
        <div>
          <strong>0</strong>
          <span>Reviews</span>
        </div>
        <div>
          <strong>
            <Package size={17} aria-hidden="true" />
            {productCount}
            {shop.productsApproximate ? '+' : ''}
          </strong>
          <span>Products</span>
        </div>
      </div>
      <section className={styles.about}>
        <h5>About this shop</h5>
        <p>{shop.description}</p>
      </section>
    </div>
  )
}

/** V6 tabs: a single layout and slide animation for Preview and the real Market Shop. */
export function ShopStorefrontTabs({
  shop,
  showProducts = true,
  memberSince,
  onTabChange,
}: {
  shop: ShopStorefrontDisplayData
  showProducts?: boolean
  memberSince?: string | null
  onTabChange?: (tab: 'products' | 'reviews' | 'about') => void
}) {
  const prefix = showProducts ? 'shop-preview' : 'shop-public'
  const [activeTab, setActiveTab] = useState<'products' | 'reviews' | 'about'>(
    showProducts ? 'products' : 'reviews'
  )
  const [tabDirection, setTabDirection] = useState(1)
  const reducedMotion = useReducedMotion()
  const tabOrder: Array<'products' | 'reviews' | 'about'> = showProducts
    ? ['products', 'reviews', 'about']
    : ['reviews', 'about']
  const selectTab = (next: typeof tabOrder[number]) => {
    setTabDirection(
      tabOrder.indexOf(next) > tabOrder.indexOf(activeTab) ? 1 : -1
    )
    setActiveTab(next)
    onTabChange?.(next)
  }
  const tabMotion = {
    initial: (travel: number) => ({
      x: reducedMotion ? 0 : 54 * travel,
      opacity: reducedMotion ? 1 : 0,
    }),
    animate: { x: 0, opacity: 1 },
    exit: (travel: number) => ({
      x: reducedMotion ? 0 : -54 * travel,
      opacity: reducedMotion ? 1 : 0,
    }),
  }
  return (
    <>
      <div
        className={styles.tabs}
        role="tablist"
        aria-label={showProducts ? 'Shop preview tabs' : 'Shop sections'}
      >
        {showProducts && (
          <button
            type="button"
            id={`${prefix}-products-tab`}
            role="tab"
            aria-controls={`${prefix}-tabpanel`}
            aria-selected={activeTab === 'products'}
            onClick={() => selectTab('products')}
          >
            Products (0)
            {activeTab === 'products' && (
              <motion.span
                className={styles.tabIndicator}
                layoutId={`${prefix}-active-indicator`}
                transition={{
                  duration: reducedMotion ? 0 : 0.25,
                  ease: [0.22, 1, 0.36, 1],
                }}
                aria-hidden="true"
              />
            )}
          </button>
        )}
        <button
          type="button"
          id={`${prefix}-reviews-tab`}
          role="tab"
          aria-controls={`${prefix}-tabpanel`}
          aria-selected={activeTab === 'reviews'}
          onClick={() => selectTab('reviews')}
        >
          Reviews (0)
          {activeTab === 'reviews' && (
            <motion.span
              className={styles.tabIndicator}
              layoutId={`${prefix}-active-indicator`}
              transition={{
                duration: reducedMotion ? 0 : 0.25,
                ease: [0.22, 1, 0.36, 1],
              }}
              aria-hidden="true"
            />
          )}
        </button>
        <button
          type="button"
          id={`${prefix}-about-tab`}
          role="tab"
          aria-controls={`${prefix}-tabpanel`}
          aria-selected={activeTab === 'about'}
          onClick={() => selectTab('about')}
        >
          About
          {activeTab === 'about' && (
            <motion.span
              className={styles.tabIndicator}
              layoutId={`${prefix}-active-indicator`}
              transition={{
                duration: reducedMotion ? 0 : 0.25,
                ease: [0.22, 1, 0.36, 1],
              }}
              aria-hidden="true"
            />
          )}
        </button>
      </div>
      <div className={styles.tabViewport}>
        <AnimatePresence mode="wait" initial={false} custom={tabDirection}>
          <motion.div
            key={activeTab}
            id={`${prefix}-tabpanel`}
            className={
              activeTab === 'about' ? styles.aboutTabContent : styles.empty
            }
            role="tabpanel"
            aria-labelledby={`${prefix}-${activeTab}-tab`}
            variants={tabMotion}
            custom={tabDirection}
            initial="initial"
            animate="animate"
            exit="exit"
            transition={{
              duration: reducedMotion ? 0 : 0.27,
              ease: [0.22, 1, 0.36, 1],
            }}
          >
            {activeTab === 'products' && (
              <>
                <Package size={24} aria-hidden="true" />
                <strong>No products yet</strong>
                <span>
                  Products will appear here after your Shop is created.
                </span>
              </>
            )}
            {activeTab === 'reviews' && (
              <>
                <Star size={24} fill="currentColor" aria-hidden="true" />
                <strong>No reviews yet</strong>
                <span>Reviews will appear after completed Shop orders.</span>
              </>
            )}
            {activeTab === 'about' && (
              <section
                className={styles.aboutPanel}
                aria-label="About this shop"
              >
                <div className={styles.aboutHero}>
                  <div className={styles.aboutHeading}>
                    <h3>About {shop.name}</h3>
                    {shop.uwoVerified && (
                      <span className={styles.aboutUwoBadge}>
                        <CheckCircle2 size={15} aria-hidden="true" /> UWO
                        Verified
                      </span>
                    )}
                  </div>
                  <p className={styles.aboutHeroDescription}>
                    {shop.description}
                  </p>
                </div>
                <dl className={styles.aboutFacts}>
                  <div>
                    <dt>
                      <ShoppingBag size={15} aria-hidden="true" /> Category
                    </dt>
                    <dd>{shop.category}</dd>
                  </div>
                  <div>
                    <dt>
                      <CalendarDays size={15} aria-hidden="true" /> Member since
                    </dt>
                    <dd>
                      {memberSince
                        ? new Date(memberSince).toLocaleDateString('en-CA', {
                            month: 'long',
                            year: 'numeric',
                          })
                        : 'After shop creation'}
                    </dd>
                  </div>
                  <div>
                    <dt>
                      <MailCheck size={15} aria-hidden="true" /> Email
                      verification
                    </dt>
                    <dd
                      className={
                        shop.emailVerified ? styles.aboutVerified : undefined
                      }
                    >
                      {shop.emailVerified && (
                        <CheckCircle2 size={15} aria-hidden="true" />
                      )}
                      {shop.emailVerified ? 'Verified' : 'Not verified'}
                    </dd>
                  </div>
                  <div>
                    <dt>
                      <Sparkles size={15} aria-hidden="true" /> Membership
                    </dt>
                    <dd>
                      {shop.membershipTier ? (
                        <span className={styles.aboutMembership}>
                          Shop {shop.membershipTier === 'pro' ? 'Pro' : 'Plus'}
                        </span>
                      ) : (
                        'Not active'
                      )}
                    </dd>
                  </div>
                </dl>
                {shop.about && (
                  <div className={styles.aboutStory}>
                    <span>OUR STORY</span>
                    <p>{shop.about}</p>
                  </div>
                )}
              </section>
            )}
          </motion.div>
        </AnimatePresence>
      </div>
    </>
  )
}

/** One blurred backdrop for the full Shop surface, in Preview and Market. */
export function ShopStorefrontBackdrop({
  imageUrl,
  fallbackImage,
}: {
  imageUrl: string
  fallbackImage?: string
}) {
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [imageUrl, fallbackImage])
  const [fallbackFailed, setFallbackFailed] = useState(false)
  useEffect(() => setFallbackFailed(false), [imageUrl, fallbackImage])
  const source = failed || !imageUrl
    ? (!fallbackFailed && fallbackImage !== imageUrl ? fallbackImage : undefined)
    : imageUrl
  return (
    <div className={styles.surfaceBackdrop} aria-hidden="true">
      {source && (
        // eslint-disable-next-line @next/next/no-img-element -- Controlled Shop image URL or local preview blob.
        <img src={source} alt="" onError={() => { if (source === imageUrl) setFailed(true); else setFallbackFailed(true) }} />
      )}
    </div>
  )
}

/** One V6 desktop/mobile structure, shared by Setup Preview and real Shop. */
export function ShopStorefrontDashboard({
  shop,
  showProducts = true,
  memberSince,
  contact,
  contactLoading = false,
  report,
}: {
  shop: ShopStorefrontDisplayData
  showProducts?: boolean
  memberSince?: string | null
  contact?: () => void
  contactLoading?: boolean
  report?: () => void
}) {
  const [activeTab, setActiveTab] = useState<'products' | 'reviews' | 'about'>(
    showProducts ? 'products' : 'reviews'
  )
  return (
    <div
      className={styles.dashboard}
      data-active-tab={showProducts ? undefined : activeTab}
    >
      <div className={styles.dashboardInfo}>
        <ShopStorefrontSummary shop={shop} />
        <ShopStorefrontActions
          contact={contact}
          contactLoading={contactLoading}
          report={report}
        />
      </div>
      <div className={styles.dashboardTabs}>
        <ShopStorefrontTabs
          shop={shop}
          showProducts={showProducts}
          memberSince={memberSince}
          onTabChange={setActiveTab}
        />
      </div>
    </div>
  )
}

const noPreviewAction = () => undefined

/** The exact V6 Shop action row; behavior is owned by the caller. */
export function ShopStorefrontActions({
  contact,
  contactLoading = false,
  report,
}: {
  contact?: () => void
  contactLoading?: boolean
  report?: () => void
}) {
  return (
    <div className={styles.actions}>
      <ShiningButton
        variant="purple"
        disabled={!contact}
        loading={contactLoading}
        onClick={contact ?? noPreviewAction}
      >
        Contact Shop
      </ShiningButton>
      <ShiningButton
        variant="red"
        showArrow={false}
        disabled={!report}
        onClick={report ?? noPreviewAction}
      >
        Report Shop
      </ShiningButton>
    </div>
  )
}

/**
 * A read-only storefront surface for pre-provisioning. It intentionally owns
 * no Shop ID, API request, favorite, report, or contact mutation. The same
 * visual contract can later be supplied by the public Shop-page projection.
 */
export function ShopStorefrontPreview({
  shop,
}: {
  shop: ShopStorefrontPreviewData
}) {
  const [previewLiked, setPreviewLiked] = useState(false)
  return (
    <section className={styles.preview} aria-label="Shop Page Preview">
      <ShopStorefrontBackdrop imageUrl={shop.imageUrl} />
      <ShopStorefrontHero
        shop={shop}
        imageUrl={shop.imageUrl}
        favorite={{
          liked: previewLiked,
          // Preview never invokes a Shop favorite mutation.
          disabled: true,
          label: 'Preview favorite (visual only)',
          onChange: setPreviewLiked,
        }}
      />

      <ShopStorefrontDashboard shop={shop} />
    </section>
  )
}
