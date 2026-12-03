import { ContentReadError } from '@/components/listings/content-state-error'
import { useRouter } from 'next/router'

import gridStyles from '@/components/infinite-grid.module.css'
import { ListingSkeletonGrid } from '@/components/ui/workspace-skeletons'
import { usePublicShopRead } from '@/hooks/use-public-shop-read'
import { readPublicShop } from '@/lib/public-shop-api'
import { readResaleStorefront } from '@/lib/public-seller'

import { ShopPage } from './shop-page'

/** Market-owned detail: no second app shell or standalone storefront. */
export function MarketShopDetail({ username, resaleSellerId }: { username: string; resaleSellerId?: string }) {
  const resale = Boolean(resaleSellerId)
  const router = useRouter()
  const result = usePublicShopRead(resaleSellerId ? `resale:${resaleSellerId}:1` : `${username}:1`, (signal) =>
    resaleSellerId ? readResaleStorefront(resaleSellerId, 1, signal) : readPublicShop(username, { page: 1, pageSize: 15 }, signal)
  )
  const shop = result.data?.state === 'available' ? result.data : null
  const statusMessage =
    result.data?.state === 'not_found'
      ? (resale ? 'Seller not found.' : 'Shop not found.')
      : result.data?.state === 'unavailable'
      ? (resale ? 'This seller is unavailable.' : 'This Shop is unavailable.')
      : result.error

  const back = () => {
    void router.push('/listings', undefined, { shallow: true, scroll: false })
  }
  return (
    <section aria-label={resale ? 'Seller details' : 'Shop details'} style={{ width: '100%', minWidth: 0 }}>
      <button
        type="button"
        onClick={back}
        style={{ margin: '16px 0', color: '#cdb6e2', fontSize: 14 }}
      >
        {resale ? '← Back to Resale' : '← Back to Shops'}
      </button>
      {result.loading && !shop && <ListingSkeletonGrid className={gridStyles.grid} count={6} />}
      {statusMessage && (
        <ContentReadError title={statusMessage} variant={resale ? 'purple' : 'green'} onRetry={result.retry} />
      )}
      {shop && <ShopPage key={resaleSellerId ?? shop.shop.username} {...shop} embedded resaleSellerId={resaleSellerId} />}
    </section>
  )
}
