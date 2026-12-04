import { ContentReadError } from '@/components/listings/content-state-error'
import { UserRound } from 'lucide-react'
import type { CSSProperties } from 'react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/router'
import ShiningButton from '@/components/animata/button/shining-button'
import { useAuthModal } from '@/components/auth/auth-modal'
import DiscoverButton from '@/components/discover-button'
import FilterInteraction from '@/components/filter-interaction'
import gridStyles from '@/components/infinite-grid.module.css'
import { useDesktopRouteTransition } from '@/components/navigation/desktop-route-transition'
import PulseHeart from '@/components/react-bits/pulse-heart'
import { ShopDirectory } from '@/components/shops/shop-directory'
import { MarketShopDetail } from '@/components/shops/market-shop-detail'
import { ShopDirectoryControls } from '@/components/shops/shop-directory-controls'
import { ListingSkeletonGrid } from '@/components/ui/workspace-skeletons'
import { ExpandableCard } from '@/components/velora/expandable-card'
import { useMarketReady } from '@/hooks/use-market-ready'
import { useMarketScroll } from '@/hooks/use-market-scroll'
import type { MarketPreviewListing } from '@/lib/fixtures/market-layout'
import { marketPreviewListings } from '@/lib/fixtures/market-layout'
import type { ListingFilterValues } from '@/lib/listing-filters'
import { getListings } from '@/lib/listings-api'
import { readPublicShopProducts } from '@/lib/public-shop-api'
import { publicSellerIdentifierPattern } from '@/lib/public-seller'
import {
  normalizeSearchQuery,
  searchListings,
  searchSuggestions,
} from '@/lib/market-search'
import type { SearchSuggestion } from '@/lib/market-search'
import { marketSorts } from '@/lib/market-taxonomy'
import { defaultShopDirectoryQuery } from '@/lib/shop-directory'
import type { Listing } from '@/types/listing'
import type { ShopPreview } from '@/types/shop'
import { formatListingPrice } from '@/utils/format-listing-price'
import { Link } from '@ui/link/link'

import detailStyles from './homepage-listing-demo.module.css'
import { ListingMedia } from './listing-media'
import { MarketBackground } from './market-background'
import { MarketBrandMark } from './market-brand-mark'
import { MarketControlGroup } from './market-control-group'
import { MarketFeedViewport } from './market-feed-viewport'
import type { MarketMode } from './market-feed-viewport'
import MarketFilter from './market-filter'
import type { MarketFilterValues } from './market-filter'
import styles from './market-layout.module.css'
import { MarketListingFeed } from './market-listing-feed'
import { PublishedListingCard } from './published-listing-card'
import { useMarketplaceSession } from './marketplace-session'
import { recordShopView } from '@/lib/record-marketplace-view'
import welcomeStyles from './welcome-hero.module.css'
import { WorkspaceEmpty } from './workspace-empty'

// Thin fixture adapter: the accepted Welcome card owns all expansion behavior.
function MarketCard({
  listing,
  headerHeight,
  onOverlayActiveChange,
}: {
  listing: MarketPreviewListing
  headerHeight: number
  onOverlayActiveChange: (active: boolean) => void
}) {
  const { openAuth } = useAuthModal()
  const [favorite, setFavorite] = useState(false)
  return (
    <ExpandableCard
      overlayClassName={styles.listingOverlay}
      overlayStyle={
        { '--market-header-height': `${headerHeight}px` } as CSSProperties
      }
      title={listing.price === 0 ? 'Free' : formatListingPrice(listing.price)}
      expandedTitle={listing.title}
      media={<ListingMedia images={listing.images} alt={listing.title} />}
      topAction={
        <PulseHeart
          liked={favorite}
          showCount={false}
          size={26}
          corner={22}
          idleColor="#b9a9c5"
          likedColor="#d97991"
          pillColor="transparent"
          label={favorite ? 'Remove from favorites' : 'Add to favorites'}
          onChange={(liked: boolean) => setFavorite(liked)}
        />
      }
      primaryAction={
        <ShiningButton
          variant="green"
          desktopAppearance={true}
          onClick={() => openAuth({ mode: 'signin', intent: 'contact-seller' })}
        >
          Contact seller
        </ShiningButton>
      }
      onOverlayActiveChange={onOverlayActiveChange}
    >
      <div className={detailStyles.details}>
        <p className={styles.mobileListingLocation}>
          Location: {listing.location}
        </p>
        <h4>Seller</h4>
        <p>{listing.sellerUsername}</p>
        <dl className={detailStyles.metadata}>
          <dt>Condition</dt>
          <dd>{listing.condition}</dd>
          <dt>Category</dt>
          <dd>{listing.category}</dd>
        </dl>
        <h4>Description</h4>
        <p className={detailStyles.description}>{listing.description}</p>
      </div>
    </ExpandableCard>
  )
}

function MarketBreadcrumb({
  activeTab,
  applied,
  setApplied,
}: {
  activeTab: 'favorites' | 'popular'
  applied: MarketFilterValues
  setApplied: (
    update: (previous: MarketFilterValues) => MarketFilterValues
  ) => void
}) {
  const category = applied.category
  return (
    <nav className={styles.breadcrumb} aria-label="Listing categories">
      <ol>
        {activeTab === 'popular' && !category ? (
          <li aria-current="page">Resale</li>
        ) : (
          <>
            <li>
              <button
                type="button"
                onClick={() =>
                  setApplied((previous) => ({
                    ...previous,
                    category: '',
                    subcategory: '',
                  }))
                }
              >
                {activeTab === 'popular' ? 'Resale' : 'Shop'}
              </button>
            </li>
            <li className={styles.breadcrumbSeparator} aria-hidden="true">
              ›
            </li>
            {category ? (
              <>
                <li className={styles.breadcrumbCategory}>
                  {applied.subcategory ? (
                    <button
                      type="button"
                      title={category}
                      onClick={() =>
                        setApplied((previous) => ({
                          ...previous,
                          subcategory: '',
                        }))
                      }
                    >
                      {category}
                    </button>
                  ) : (
                    <span aria-current="page" title={category}>
                      {category}
                    </span>
                  )}
                </li>
                {applied.subcategory && (
                  <>
                    <li
                      className={styles.breadcrumbSeparator}
                      aria-hidden="true"
                    >
                      ›
                    </li>
                    <li className={styles.breadcrumbCurrent}>
                      <span aria-current="page" title={applied.subcategory}>
                        {applied.subcategory}
                      </span>
                    </li>
                  </>
                )}
              </>
            ) : (
              <li aria-current="page">All listings</li>
            )}
          </>
        )}
      </ol>
    </nav>
  )
}

export function MarketLayout({
  values,
  initialListings,
  initialError,
  shops = [],
}: {
  values: ListingFilterValues
  initialListings?: Listing[]
  initialError?: string | null
  shops?: ShopPreview[]
}) {
  const router = useRouter()
  const navigateHome = useDesktopRouteTransition()
  const [realListings, setRealListings] = useState(initialListings)
  const [listingError, setListingError] = useState(initialError || '')
  const [listingPending, setListingPending] = useState(Boolean(initialError))
  const [reload, setReload] = useState(0)
  const hasListingResult = useRef(initialListings !== undefined && !initialError)
  useEffect(() => {
    if (!initialListings) return undefined
    let active = true
    let version = 0
    const refresh = async () => {
      const request = ++version
      // An existing SSR result (including an empty result) stays visible during revalidation.
      setListingPending(!hasListingResult.current)
      setListingError('')
      try {
        const rows: Listing[] = []
        let page = 1
        let next: Listing[]
        do {
          next = await getListings({
            page,
            pageSize: 100,
            status: 'available',
            channel: 'resale',
          })
          rows.push(...next)
          page += 1
          if (!active || request !== version) return
        } while (next.length === 100)
        if (active && request === version) {
          hasListingResult.current = true
          const next = rows.filter(
            (item) => item.publishedAt && item.status === 'available'
          )
          setRealListings(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next)
          setListingError('')
        }
      } catch (reason) {
        if (active && request === version)
          setListingError(
            reason instanceof Error
              ? reason.message
              : 'Marketplace unavailable. Please try again.'
          )
      } finally {
        if (active && request === version) setListingPending(false)
      }
    }
    refresh()
    window.addEventListener('focus', refresh)
    window.addEventListener('marketplace-listings-changed', refresh)
    return () => {
      active = false
      window.removeEventListener('focus', refresh)
      window.removeEventListener('marketplace-listings-changed', refresh)
    }
  }, [initialListings, reload])
  const source = useMemo(
    () =>
      realListings
        ? realListings.map((listing) => ({
            ...listing,
            // New listings may intentionally omit a subcategory. The existing
            // Market search fixture contract uses an empty string for that case.
            subcategory: listing.subcategory ?? '',
            images: listing.photoUrls,
            location: listing.pickupArea as MarketPreviewListing['location'],
            condition:
              listing.condition as unknown as MarketPreviewListing['condition'],
            status: 'available' as const,
            sellerUsername: listing.seller.displayName,
          }))
        : marketPreviewListings,
    [realListings]
  )
  const [isApp, setIsApp] = useState(false)
  useEffect(() => {
    // The page uses document scrolling; panel onScroll handlers cannot reach it.
    // Match their transparent/near-white thumb and resettable 600ms idle hide.
    const root = document.documentElement
    const desktop = window.matchMedia('(min-width: 1024px)')
    let idle: ReturnType<typeof setTimeout>
    let lastY = window.scrollY
    const hide = () => root.classList.remove(styles.viewportScrolling)
    const scroll = () => {
      if (!desktop.matches || window.scrollY === lastY) return
      lastY = window.scrollY
      root.classList.add(styles.viewportScrolling)
      clearTimeout(idle)
      idle = setTimeout(hide, 600)
    }
    const update = () => {
      clearTimeout(idle)
      hide()
      lastY = window.scrollY
      root.classList.toggle(styles.desktopViewport, desktop.matches)
    }
    update()
    window.addEventListener('scroll', scroll, { passive: true })
    desktop.addEventListener('change', update)
    return () => {
      clearTimeout(idle)
      window.removeEventListener('scroll', scroll)
      desktop.removeEventListener('change', update)
      root.classList.remove(styles.desktopViewport, styles.viewportScrolling)
    }
  }, [])
  const [pageNumber, setPageNumber] = useState(1)
  const toolbar = useRef<HTMLElement>(null)
  const marketRoot = useRef<HTMLElement>(null)
  useMarketReady(marketRoot)
  const browsingTop = useRef<HTMLDivElement>(null)
  const pageScroll = useRef<ReturnType<typeof setTimeout>>()
  const { animateTo, cancel: cancelScroll } = useMarketScroll()
  const [headerHeight, setHeaderHeight] = useState(0)
  const [headerWidth, setHeaderWidth] = useState(0)
  const [cardActive, setCardActive] = useState(false)
  const [shopDetailActive, setShopDetailActive] = useState(false)
  const [shopQuery, setShopQuery] = useState(defaultShopDirectoryQuery)
  const cardPresence = useCallback((active: boolean) => {
    // Fixed descendants bypass the body's scrollbar compensation. Preserve
    // the real unlocked header width before changing its positioning.
    if (active && toolbar.current)
      setHeaderWidth(toolbar.current.getBoundingClientRect().width)
    setCardActive(active)
  }, [])
  const [appliedQuery, setAppliedQuery] = useState(
    normalizeSearchQuery(values.search)
  )
  const [draftQuery, setDraftQuery] = useState(appliedQuery)
  useEffect(
    () => setAppliedQuery(normalizeSearchQuery(values.search)),
    [values.search]
  )
  const [searchDismissSignal, setSearchDismissSignal] = useState(0)
  const cancelPageScroll = useCallback(() => {
    clearTimeout(pageScroll.current)
    cancelScroll()
  }, [cancelScroll])
  useEffect(() => {
    const header = toolbar.current
    if (!header) return undefined
    const observer = new ResizeObserver(() =>
      setHeaderHeight(header.getBoundingClientRect().height)
    )
    observer.observe(header)
    return () => observer.disconnect()
  }, [])
  const [closing, setClosing] = useState(false)
  useEffect(
    () => () => {
      cancelPageScroll()
    },
    [cancelPageScroll]
  )
  const scrollToBrowsingTop = () => {
    const target = browsingTop.current
    if (!target) return
    const offset = toolbar.current?.getBoundingClientRect().height || 0
    const destination = Math.max(
      0,
      window.scrollY + target.getBoundingClientRect().top - offset
    )
    animateTo(destination)
  }
  const changePage = (page: number) => {
    if (page === pageNumber) return
    cancelPageScroll()
    setPageNumber(page)
    pageScroll.current = setTimeout(scrollToBrowsingTop, 200)
  }
  useEffect(() => {
    const query = window.matchMedia('(max-width: 1023px)')
    const update = () => {
      cancelPageScroll()
      setIsApp(query.matches)
    }
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [cancelPageScroll])
  const [applied, setApplied] = useState<MarketFilterValues>({
    category: '',
    subcategory: '',
    place: '',
  })
  const [marketMode, setMarketMode] = useState<MarketMode>(() =>
    router.query.shop === 'demo-luna' ? 'shop' : 'resale'
  )
  // A deep link is an arrival instruction, not persistent tab state.
  const [dismissedDemoEntry, setDismissedDemoEntry] = useState(false)
  const selectedShop =
    router.isReady &&
    typeof router.query.shop === 'string' &&
    router.query.shop !== 'demo-luna'
      ? router.query.shop
      : null
  const selectedSeller = router.isReady && typeof router.query.seller === 'string' && publicSellerIdentifierPattern.test(router.query.seller) ? router.query.seller : null
  const selectedDetail = selectedSeller ? `resale:${selectedSeller}` : selectedShop
  const openDemoShop =
    router.isReady && router.query.shop === 'demo-luna' && !dismissedDemoEntry
  const previousShop = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (!router.isReady) return undefined
    const wasInDetail = previousShop.current !== null
    const previousDetail = previousShop.current
    previousShop.current = selectedDetail
    if (!selectedDetail && !wasInDetail) return undefined

    const scrollKey = previousDetail?.startsWith('resale:') ? 'uu-market-resale-return-scroll' : 'uu-market-shop-return-scroll'
    const stored = !selectedDetail
      ? window.sessionStorage.getItem(scrollKey)
      : null
    if (!selectedDetail)
      window.sessionStorage.removeItem(scrollKey)
    const parsed = stored === null ? NaN : Number(stored)
    const target = selectedDetail
      ? 0
      : Number.isFinite(parsed) && parsed >= 0
      ? parsed
      : Math.max(
          0,
          window.scrollY +
            (browsingTop.current?.getBoundingClientRect().top ?? 0) -
            (toolbar.current?.getBoundingClientRect().height ?? 0)
        )
    let frame = 0
    let attempts = 0
    const restore = () => {
      // Shop directory may hydrate after the route changes; wait for enough
      // document height instead of clamping the saved scroll too early.
      const available = Math.max(
        0,
        document.documentElement.scrollHeight - window.innerHeight
      )
      if (!selectedDetail && target > available && attempts++ < 90) {
        frame = requestAnimationFrame(restore)
        return
      }
      window.scrollTo({ top: target, behavior: 'instant' as ScrollBehavior })
    }
    frame = requestAnimationFrame(restore)
    return () => cancelAnimationFrame(frame)
  }, [router.isReady, selectedDetail])

  useEffect(() => {
    if (selectedSeller) setMarketMode('resale')
    else if (openDemoShop || selectedShop) setMarketMode('shop')
  }, [openDemoShop, selectedShop, selectedSeller])
  const viewSeller = useCallback((id: string) => {
    if (!publicSellerIdentifierPattern.test(id)) return
    window.sessionStorage.setItem('uu-market-resale-return-scroll', String(window.scrollY))
    void router.push({ pathname: '/listings', query: { seller: id } }, undefined, { shallow: true, scroll: false })
  }, [router])
  const { seller } = useMarketplaceSession()
  const viewShop = useCallback((listing: Listing) => {
    const shop = listing.shop
    if (!shop || !shop.username) return
    window.sessionStorage.setItem('uu-market-shop-return-scroll', String(window.scrollY))
    void router.push({ pathname: '/listings', query: { shop: shop.username } }, undefined, { shallow: true, scroll: false }).then(navigated => {
      if (!navigated) window.sessionStorage.removeItem('uu-market-shop-return-scroll')
      if (navigated && seller && seller.id !== listing.seller.id) recordShopView(shop.id)
    }).catch(() => window.sessionStorage.removeItem('uu-market-shop-return-scroll'))
  }, [router, seller])
  const activeTab = marketMode === 'resale' ? 'popular' : 'favorites'
  const [shopSearchRows, setShopSearchRows] = useState<Listing[]>([])
  const [shopSearchStatus, setShopSearchStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [shopSearchRetry, setShopSearchRetry] = useState(0)
  useEffect(() => {
    if (marketMode !== 'shop') return undefined
    let active = true
    let version = 0
    const controller = new AbortController()
    const refresh = async () => {
      const request = ++version
      setShopSearchStatus(previous => previous === 'ready' ? previous : 'loading')
      try {
        const rows = new Map<string, Listing>()
        let page = 1
        let hasNext: boolean
        do {
          const response = await readPublicShopProducts({ sort: 'newest', page, pageSize: 25 }, controller.signal)
          if (!active || request !== version) return
          for (const item of response.listings) {
            if (item.listingChannel === 'shop' && item.status === 'available') rows.set(item.id, item)
          }
          hasNext = response.hasNextPage
          page += 1
        } while (hasNext)
        if (active && request === version) {
          const next = Array.from(rows.values())
          setShopSearchRows(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next)
          setShopSearchStatus('ready')
        }
      } catch {
        if (active && request === version) {
          setShopSearchRows([])
          setShopSearchStatus('error')
        }
      }
    }
    void refresh()
    window.addEventListener('focus', refresh)
    window.addEventListener('marketplace-listings-changed', refresh)
    return () => {
      active = false
      controller.abort()
      window.removeEventListener('focus', refresh)
      window.removeEventListener('marketplace-listings-changed', refresh)
    }
  }, [marketMode, shopSearchRetry])
  const suggestions = useMemo(() => {
    if (marketMode === 'resale') return searchSuggestions(source, draftQuery)
    const rows = shopSearchStatus === 'ready' ? shopSearchRows : []
    return searchSuggestions(rows, draftQuery).filter((item) => item.kind !== 'category')
  }, [marketMode, source, draftQuery, shopSearchRows, shopSearchStatus])
  const category = applied.category
  const location = applied.place
  const [activePanel, setActivePanel] = useState<
    'filter' | 'search' | 'sort' | null
  >(null)
  const panelCloseTimer = useRef<ReturnType<typeof setTimeout>>()
  const closePanel = useCallback(() => {
    if (activePanel === 'search') setSearchDismissSignal((signal) => signal + 1)
    clearTimeout(panelCloseTimer.current)
    setClosing(true)
    panelCloseTimer.current = setTimeout(() => {
      setActivePanel(null)
      setClosing(false)
    }, 180)
  }, [activePanel])
  useEffect(() => () => clearTimeout(panelCloseTimer.current), [])
  const searchFocus = useCallback((open: boolean) => {
    if (!open) {
      setClosing(true)
      clearTimeout(panelCloseTimer.current)
      panelCloseTimer.current = setTimeout(() => {
        setActivePanel(null)
        setClosing(false)
      }, 180)
      return
    }
    clearTimeout(panelCloseTimer.current)
    setClosing(false)
    setActivePanel('search')
  }, [])
  const openSort = useCallback(
    (open: boolean) => {
      if (!open) {
        closePanel()
        return
      }
      clearTimeout(panelCloseTimer.current)
      setClosing(false)
      setActivePanel('sort')
    },
    [closePanel]
  )
  const openFilter = useCallback(
    (open: boolean) => {
      if (!open) {
        closePanel()
        return
      }
      clearTimeout(panelCloseTimer.current)
      setClosing(false)
      setActivePanel('filter')
    },
    [closePanel]
  )
  const [sort, setSort] = useState('newest')
  useEffect(() => {
    cancelPageScroll()
    setPageNumber(1)
  }, [
    category,
    location,
    applied.subcategory,
    sort,
    appliedQuery,
    cancelPageScroll,
  ])
  const items = useMemo(
    () =>
      searchListings(source, appliedQuery)
        .filter(
          (listing) =>
            (!category || listing.category === category) &&
            (!location || listing.location === location) &&
            (!applied.subcategory ||
              listing.subcategory === applied.subcategory)
        )
        .sort((a, b) => {
          if (sort === 'price-asc') return a.price - b.price
          if (sort === 'price-desc') return b.price - a.price
          return appliedQuery ? 0 : b.createdAt.localeCompare(a.createdAt)
        })
        .map((listing) => ({
          id: listing.id,
          title: listing.title,
          customContent: realListings ? (
            <PublishedListingCard
              listing={realListings.find((item) => item.id === listing.id)!}
              marketLayout
              onViewSeller={() => viewSeller(realListings.find((item) => item.id === listing.id)!.seller.id)}
              overlayClassName={styles.listingOverlay}
              overlayStyle={
                {
                  '--market-header-height': `${headerHeight}px`,
                } as CSSProperties
              }
              onOverlayActiveChange={cardPresence}
            />
          ) : (
            <MarketCard
              listing={listing as MarketPreviewListing}
              headerHeight={headerHeight}
              onOverlayActiveChange={cardPresence}
            />
          ),
        })),
    [
      category,
      location,
      applied.subcategory,
      sort,
      appliedQuery,
      headerHeight,
      cardPresence,
      source,
      realListings,
      viewSeller,
    ]
  )
  const shopSearchItems = useMemo(
    () => searchListings(shopSearchRows, appliedQuery).map((listing) => ({
      id: listing.id,
      title: listing.title,
      customContent: <PublishedListingCard
        listing={listing}
        marketLayout
        onViewShop={listing.shop ? () => viewShop(listing) : undefined}
        overlayClassName={styles.listingOverlay}
        overlayStyle={{ '--market-header-height': `${headerHeight}px` } as CSSProperties}
        onOverlayActiveChange={cardPresence}
      />,
    })),
    [shopSearchRows, appliedQuery, headerHeight, cardPresence, viewShop]
  )
  const browsing = (
    <MarketListingFeed
      isApp={isApp}
      items={items}
      repeat={!realListings}
      feedKey={`${category}-${applied.subcategory}-${location}-${sort}-${appliedQuery}`}
      pageNumber={pageNumber}
      onChangePage={changePage}
      onReturnToTop={() => {
        cancelPageScroll()
        scrollToBrowsingTop()
      }}
    />
  )
  return (
    <main
      ref={marketRoot}
      data-uu-shop-market={marketMode === 'shop' || selectedSeller ? 'true' : undefined}
      className={`${styles.page} ${!items.length ? styles.emptyPage : ''}`}
    >
      <MarketBackground mode={marketMode} />
      {cardActive && (
        <div aria-hidden="true" style={{ height: headerHeight }} />
      )}
      <header
        ref={toolbar}
        style={{ '--market-header-width': `${headerWidth}px` } as CSSProperties}
        className={`${styles.stickyHeader} ${
          cardActive ? styles.pinnedHeader : ''
        }`}
      >
        <div className={styles.mobileBrand}>
          <MarketBrandMark />
          <span>Usual & Unusual</span>
        </div>
        <div className={styles.toolbar}>
          <h1 className={`${welcomeStyles.brand} ${styles.brandHeading}`}>
            <MarketBrandMark /> Usual & Unusual
          </h1>
          <div className={styles.discoverSpace}>
            <DiscoverButton
              activeTab={activeTab}
              query={appliedQuery}
              suggestions={suggestions}
              focusActive={activePanel === 'search'}
              focusClosing={closing}
              dismissSignal={searchDismissSignal}
              onTabChange={(tab) => {
                // Only an explicit tab action resets the browsing position.
                // Keep the horizontal MarketFeedViewport animation intact.
                cancelPageScroll()
                const target = browsingTop.current
                if (target) {
                  const offset = toolbar.current?.getBoundingClientRect().height ?? 0
                  window.scrollTo({
                    top: Math.max(0, window.scrollY + target.getBoundingClientRect().top - offset),
                    behavior: 'instant' as ScrollBehavior,
                  })
                }
                // An explicit Market tab switch discards the one-time arrival.
                setDismissedDemoEntry(true)
                setShopDetailActive(false)
                setShopQuery(defaultShopDirectoryQuery)
                setAppliedQuery('')
                setDraftQuery('')
                setPageNumber(1)
                setMarketMode(tab === 'popular' ? 'resale' : 'shop')
                if (
                  router.query.shop !== undefined ||
                  router.query.product !== undefined ||
                  router.query.seller !== undefined
                ) {
                  const nextQuery = { ...router.query }
                  delete nextQuery.shop
                  delete nextQuery.product
                  delete nextQuery.seller
                  void router.replace(
                    { pathname: router.pathname, query: nextQuery },
                    undefined,
                    { shallow: true, scroll: false }
                  )
                }
              }}
              onDraftChange={setDraftQuery}
              onApply={(query) => {
                setAppliedQuery(query)
                setPageNumber(1)
                cancelPageScroll()
              }}
              onFocusChange={searchFocus}
              onDismiss={() => {
                if (activePanel === 'search') closePanel()
              }}
              onSelect={(suggestion: SearchSuggestion) => {
                if (suggestion.kind === 'search') {
                  setAppliedQuery(suggestion.query)
                  setPageNumber(1)
                  cancelPageScroll()
                } else if (suggestion.kind === 'listing') {
                  setAppliedQuery(normalizeSearchQuery(suggestion.label))
                  setPageNumber(1)
                  cancelPageScroll()
                } else {
                  setApplied((previous) => ({
                    ...previous,
                    category:
                      suggestion.category as MarketFilterValues['category'],
                    subcategory: suggestion.subcategory,
                  }))
                  setAppliedQuery('')
                  setPageNumber(1)
                  cancelPageScroll()
                  setSearchDismissSignal((signal) => signal + 1)
                }
                setClosing(true)
              }}
            />
          </div>
          {marketMode === 'shop' && !selectedShop ? (
            <ShopDirectoryControls query={shopQuery} onChange={setShopQuery} />
          ) : (
            <MarketControlGroup anchorSort>
              <FilterInteraction
                label="Sort"
                hasChevron
                hideCompactChevron
                panelTheme="light"
                isOpen={activePanel === 'sort'}
                isClosing={closing}
                options={[...marketSorts]}
                value={sort}
                onOpenChange={openSort}
                onChange={setSort}
              />
              <FilterInteraction
                label="Filter"
                hasChevron
                hideCompactChevron
                panelTheme="light"
                isOpen={activePanel === 'filter'}
                isClosing={closing}
                onOpenChange={openFilter}
              >
                <MarketFilter
                  marketControls
                  lightPanel={true}
                  actionVariant={marketMode === 'shop' ? 'green' : 'purple'}
                  applied={applied}
                  onDismiss={() => openFilter(false)}
                  onConfirm={(draft) => {
                    setApplied(draft)
                    openFilter(false)
                  }}
                />
              </FilterInteraction>
            </MarketControlGroup>
          )}
          <nav className={styles.desktopNav} aria-label="Market navigation">
            <Link
              href="/home"
              prefetch={false}
              aria-label="Home"
              className={styles.homeControl}
              onClick={(event) => navigateHome(event, '/home')}
            >
              <UserRound size={24} />
            </Link>
          </nav>
        </div>
      </header>
      <div ref={browsingTop} className={styles.content}>
        {!shopDetailActive && !selectedDetail && (
          <MarketBreadcrumb
            activeTab={activeTab}
            applied={applied}
            setApplied={setApplied}
          />
        )}
        <MarketFeedViewport
          mode={marketMode}
          shop={
            appliedQuery ? (
              <section aria-label="Shop product search results">
                <h2>Shop Products</h2>
                {shopSearchStatus === 'loading' && <ListingSkeletonGrid className={`${gridStyles.grid} ${styles.resaleGrid}`} />}
                {shopSearchStatus === 'error' && <ContentReadError title="Unable to load Shop products" variant="green" onRetry={() => setShopSearchRetry((value) => value + 1)} />}
                {shopSearchStatus === 'ready' && (shopSearchItems.length ? <MarketListingFeed
                  isApp={isApp}
                  items={shopSearchItems}
                  repeat={false}
                  feedKey={`shop-search-${appliedQuery}`}
                  pageNumber={pageNumber}
                  onChangePage={changePage}
                  onReturnToTop={scrollToBrowsingTop}
                /> : <WorkspaceEmpty>{`No Shop products found for "${appliedQuery}"`}</WorkspaceEmpty>)}
              </section>
            ) : selectedShop ? (
              <MarketShopDetail key={selectedShop} username={selectedShop} />
            ) : (
              <ShopDirectory
                shops={shops}
                query={shopQuery}
                demo={openDemoShop}
                autoOpenDemo={openDemoShop}
                targetDemoProductId={
                  openDemoShop &&
                  typeof router.query.product === 'string' &&
                  /^local-demo-luna-product-\d+$/.test(router.query.product)
                    ? router.query.product
                    : undefined
                }
                overlayClassName={styles.listingOverlay}
                overlayStyle={
                  {
                    '--market-header-height': `${headerHeight}px`,
                  } as CSSProperties
                }
                onDetailActiveChange={setShopDetailActive}
                onOverlayActiveChange={cardPresence}
              />
            )
          }
          resale={
            selectedSeller ? <MarketShopDetail key={selectedSeller} username={selectedSeller} resaleSellerId={selectedSeller} /> : <>
              {listingError && (
                <ContentReadError title="Unable to load products" message={listingError} onRetry={() => setReload((current) => current + 1)} />
              )}
              {listingPending && !items.length && (
                <ListingSkeletonGrid
                  className={`${gridStyles.grid} ${styles.resaleGrid}`}
                />
              )}
              {items.length > 0 && browsing}
              {!listingPending && !items.length && !listingError && (
                <WorkspaceEmpty>
                  {appliedQuery ? (
                    `No listings found for "${appliedQuery}"`
                  ) : (
                    <span>
                      No listings match your filters.
                      <br />
                      Try another search or clear the filters.
                    </span>
                  )}
                </WorkspaceEmpty>
              )}
            </>
          }
        />
      </div>
    </main>
  )
}
