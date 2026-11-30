import { useRouter } from 'next/router'

import gridStyles from '@/components/infinite-grid.module.css'
import { ListingSkeletonGrid } from '@/components/ui/workspace-skeletons'
import { usePublicShopRead } from '@/hooks/use-public-shop-read'
import { readPublicShop } from '@/lib/public-shop-api'

import { ShopPage } from './shop-page'

/** Market-owned detail: no second app shell or standalone storefront. */
export function MarketShopDetail({ username }: { username: string }) {
  const router = useRouter()
  const result = usePublicShopRead(`${username}:1`, (signal) =>
    readPublicShop(username, { page: 1, pageSize: 15 }, signal)
  )
  const shop = result.data?.state === 'available' ? result.data : null
  const statusMessage =
    result.data?.state === 'not_found'
      ? 'Shop not found.'
      : result.data?.state === 'unavailable'
      ? 'This Shop is unavailable.'
      : result.error

  const back = () => {
    void router.push('/listings', undefined, { shallow: true, scroll: false })
  }
  return (
    <section aria-label="Shop details" style={{ width: '100%', minWidth: 0 }}>
      <button
        type="button"
        onClick={back}
        style={{ margin: '16px 0', color: '#cdb6e2', fontSize: 14 }}
      >
        ← Back to Shops
      </button>
      {result.loading && !shop && <ListingSkeletonGrid className={gridStyles.grid} count={6} />}
      {statusMessage && (
        <p role="alert">
          {statusMessage}{' '}
          <button type="button" onClick={() => result.retry()}>
            Retry
          </button>
        </p>
      )}
      {shop && <ShopPage key={shop.shop.username} {...shop} embedded />}
    </section>
  )
}
