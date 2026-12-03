import { ContentReadError } from '@/components/listings/content-state-error'
import { ArrowRight } from 'lucide-react'
import { useRouter } from 'next/router'
import { useState } from 'react'

import { useMarketplaceSession } from '@/components/listings/marketplace-session'
import card from '@/components/listings/welcome-demo-cards.module.css'
import ShiningButton from '@/components/animata/button/shining-button'
import { useShopFavorite } from '@/hooks/use-shop-favorites'
import { recordShopView } from '@/lib/record-marketplace-view'
import type { ShopPreview } from '@/types/shop'

import { ShopCardPresentation } from './shop-card-presentation'

export function ShopCard({
  shop,
  preview = false,
}: {
  shop: ShopPreview
  preview?: boolean
}) {
  const router = useRouter()
  const [navigating, setNavigating] = useState(false)
  const { seller } = useMarketplaceSession()
  const favorite = useShopFavorite(preview ? undefined : shop.id)
  return (
    <ShopCardPresentation
      favorite={favorite.liked}
      confirmFavorite={true}
      favoriteDisabled={favorite.disabled}
      favoriteError={
        favorite.error ? (
          <ContentReadError compact title="Favorite status unavailable" message={favorite.error} variant="green" onRetry={favorite.retry} />
        ) : undefined
      }
      shop={{
        name: shop.shopName,
        tagline: shop.category,
        image: `/api/shop/logo-image/${encodeURIComponent(shop.username)}`,
        fallbackImage: shop.imageUrl || shop.avatarUrl,
        emailVerified: Boolean(shop.emailVerified),
        membershipTier: shop.badgeTier ?? null,
        ratingDisplay: 'new',
      }}
      action={
        preview ? (
          <button
            type="button"
            className={card.shopAction}
            onClick={() => undefined}
          >
            Go to shop <ArrowRight size={18} aria-hidden="true" />
          </button>
        ) : (
          <div className={card.shopActionWrapper}>
            <ShiningButton
              variant="green"
              loading={navigating}
              disabled={navigating}
              onClick={() => {
                if (navigating) return
                setNavigating(true)
                // Store list position before the route replaces the directory.
                window.sessionStorage.setItem(
                  'uu-market-shop-return-scroll',
                  String(window.scrollY)
                )
                void router
                  .push(
                    `/listings?shop=${encodeURIComponent(shop.username)}`,
                    undefined,
                    { scroll: false }
                  )
                  .then((navigated) => {
                    if (!navigated)
                      window.sessionStorage.removeItem('uu-market-shop-return-scroll')
                    if (
                      navigated &&
                      seller &&
                      seller.id !== shop.sellerProfileId &&
                      shop.id
                    )
                      recordShopView(shop.id)
                  })
                  .catch(() => {
                    window.sessionStorage.removeItem('uu-market-shop-return-scroll')
                  })
                  .finally(() => setNavigating(false))
              }}
            >
              {navigating ? 'Opening shop...' : 'Go to shop'}
            </ShiningButton>
          </div>
        )
      }
      onFavorite={preview ? undefined : favorite.change}
    />
  )
}
