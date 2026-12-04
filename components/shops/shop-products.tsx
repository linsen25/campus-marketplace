import { ContentReadError } from '@/components/listings/content-state-error'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useRouter } from 'next/router'
import { useMarketplaceSession } from '@/components/listings/marketplace-session'
import { recordShopView } from '@/lib/record-marketplace-view'
import type { CSSProperties } from 'react'

import grid from '@/components/infinite-grid.module.css'
import { DemoListingCard } from '@/components/listings/demo-listing-card'
import { MarketPagination } from '@/components/listings/market-pagination'
import flow from '@/components/listings/market-feed-viewport.module.css'
import { PublishedListingCard } from '@/components/listings/published-listing-card'
import { ListingSkeletonGrid } from '@/components/ui/workspace-skeletons'
import { readPublicShopProducts } from '@/lib/public-shop-api'
import type { Listing } from '@/types/listing'

import { demoShopProducts } from './shop-demo-data'
import styles from './shop-discovery.module.css'
import { useShopSectionScroll } from './use-shop-section-scroll'

const pageSize = 25
const eligible = (listing: Listing) =>
  listing.listingChannel === 'shop' && listing.status === 'available'
type Result = {
  scope: string
  status: 'error' | 'loading' | 'ready'
  listings: Listing[]
  demo: boolean
  hasNext: boolean
}

/** Shop-only public reads; demo cards never acquire persisted Listing authority. */
export function ShopProducts({
  favorites,
  allowDemo,
  onFavorite,
  overlayClassName,
  overlayStyle,
  onOverlayActiveChange,
}: {
  allowDemo: boolean
  favorites: Record<string, boolean>
  onFavorite: (id: string, value: boolean) => void
  overlayClassName?: string
  overlayStyle?: CSSProperties
  onOverlayActiveChange?: (active: boolean) => void
}) {
  const router = useRouter()
  const { seller } = useMarketplaceSession()
  const viewShop = (listing: Listing) => {
    const shop = listing.shop
    if (!shop) return
    window.sessionStorage.setItem('uu-market-shop-return-scroll', String(window.scrollY))
    void router.push({ pathname: '/listings', query: { shop: shop.username } }, undefined, { shallow: true, scroll: false }).then(navigated => {
      if (!navigated) window.sessionStorage.removeItem('uu-market-shop-return-scroll')
      if (navigated && seller && seller.id !== listing.seller.id) recordShopView(shop.id)
    }).catch(() => window.sessionStorage.removeItem('uu-market-shop-return-scroll'))
  }
  const [productPage, setProductPage] = useState(1)
  const [knownPages, setKnownPages] = useState(1)
  const [retry, setRetry] = useState(0)
  const scope = JSON.stringify([seller?.id ?? '', productPage, allowDemo])
  const emptyResult = (): Result => ({ scope, status: 'loading', listings: [], demo: false, hasNext: false })
  const [snapshot, setResult] = useState<Result>(emptyResult)
  const result = snapshot.scope === scope ? snapshot : emptyResult()
  const loadedPage = useRef(0)
  const pendingScroll = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const scrollToProducts = useShopSectionScroll(heading)
  useLayoutEffect(() => {
    if (
      result.status === 'ready' &&
      loadedPage.current === productPage &&
      pendingScroll.current
    ) {
      pendingScroll.current = false
      scrollToProducts()
    }
  }, [productPage, result, scrollToProducts])
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout> | undefined
    setResult(previous => previous.scope === scope && previous.status === 'ready' ? previous : { scope, status: 'loading', listings: [], demo: false, hasNext: false })
    const load = async () => {
      try {
        const response = await readPublicShopProducts({
          sort: 'newest',
          page: productPage,
          pageSize,
        })
        const rows = response.listings
        if (!active) return
        if (!rows.length && productPage > 1) {
          setProductPage(1)
          setKnownPages(1)
          return
        }
        // The database probes pageSize+1 before slicing, preserving page offsets.
        if (!active) return
        const hasNext = response.hasNextPage
        timer = setTimeout(
          () => setRetry((value) => value + 1),
          Math.max(100, Math.min(30000, response.refreshAfterMs))
        )
        loadedPage.current = productPage
        setKnownPages(productPage + (hasNext ? 1 : 0))
        const next: Result = {
          scope,
          status: 'ready',
          listings: rows.filter(eligible),
          demo: allowDemo && productPage === 1 && rows.length === 0,
          hasNext,
        }
        setResult(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next)
      } catch {
        if (active)
          setResult({
            scope,
            status: 'error',
            listings: [],
            demo: false,
            hasNext: false,
          })
      }
    }
    load()
    const refresh = () => setRetry((value) => value + 1)
    window.addEventListener('focus', refresh)
    return () => {
      active = false
      clearTimeout(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [productPage, retry, allowDemo, scope])
  const demoProducts = demoShopProducts
    .filter((item) => eligible(item.listing))
    .slice(0, pageSize)
  const empty = !result.demo && result.listings.length === 0
  return (
    <section
      className={styles.products}
      aria-label="Shop Products"
      data-shop-products={result.status}
      data-product-page={productPage}
    >
      <h2 ref={heading} tabIndex={-1} className={styles.allTitle}>
        Shop Products
      </h2>
      {result.status === 'loading' && (
        <ListingSkeletonGrid
          className={`${grid.grid} ${styles.productGrid}`}
          count={5}
        />
      )}
      {result.status === 'error' && (
        <ContentReadError title="Unable to load Shop products" variant="green" onRetry={() => setRetry((value) => value + 1)} />
      )}
      {result.status === 'ready' && (
        <>
          {result.demo && (
            <p className={styles.previewNote}>
              Local Shop preview &middot; Demo products, not a sales ranking
            </p>
          )}
          {empty && (
            <p
              role="status"
              style={{
                textAlign: 'center',
                color: '#f8f2fc',
                padding: '64px 0',
              }}
            >
              No products yet
            </p>
          )}
          <div
            className={`${grid.grid} ${styles.productGrid}`}
            data-shop-product-grid={true}
          >
            {result.demo
              ? demoProducts.map(({ listing, categoryLabel }) => (
                  <div key={listing.id} data-shop-product={listing.id}>
                    <DemoListingCard
                      listing={listing}
                      categoryLabel={categoryLabel}
                      favorite={Boolean(favorites[listing.id])}
                      overlayClassName={overlayClassName}
                      overlayStyle={overlayStyle}
                      onFavorite={(value) => onFavorite(listing.id, value)}
                      onOverlayActiveChange={onOverlayActiveChange}
                    />
                  </div>
                ))
              : result.listings.map((listing) => (
                  <div key={listing.id} data-shop-product={listing.id}>
                    <PublishedListingCard
                      listing={listing}
                      marketLayout
                      onViewShop={listing.shop ? () => viewShop(listing) : undefined}
                      overlayClassName={overlayClassName}
                      overlayStyle={overlayStyle}
                      onOverlayActiveChange={onOverlayActiveChange}
                    />
                  </div>
                ))}
          </div>
          {!result.demo && (knownPages > 1 || !empty) && (
            <MarketPagination
              label="Shop product pages"
              className={`${styles.sectionPagination} ${knownPages === 1 ? flow.desktopOnlyPagination : ''}`}
              page={productPage}
              pageCount={result.hasNext ? knownPages : productPage}
              unknownTotal={result.hasNext}
              onChange={(page) => {
                if (page === productPage) return
                pendingScroll.current = true
                setProductPage(page)
              }}
              onReturnToTop={scrollToProducts}
            />
          )}
        </>
      )}
    </section>
  )
}
