import type { Listing } from './listing'

/** Persistent owner profile only; not Pro entitlement or public eligibility. */
export type OwnerShop = {
  id: string
  ownerId: string
  name: string
  category: string
  description: string
  about: string | null
  tags: string[]
  /** Private owner-only Shop Logo reference; never a Profile Avatar. */
  logoPath: string | null
  createdAt: string
  updatedAt: string
}

export type UpdateShopProfileInput = Partial<
  Pick<OwnerShop, 'about' | 'category' | 'description' | 'name' | 'tags'>
>
export type CreateShopProfileInput = Pick<
  OwnerShop,
  'category' | 'description' | 'name'
> & { about?: string | null; tags?: string[] }

/** Public presentation only. Not membership, billing, or activation authority. */
export type ShopPreview = {
  id?: string
  badgeTier?: 'plus' | 'pro'
  sellerProfileId: string
  username: string
  shopName: string
  category: string
  description: string
  about?: string | null
  tags?: string[]
  memberSince?: string
  emailVerified?: boolean
  /** Canonical public seller identity only; never inferred for Shop. */
  uwoVerified?: boolean
  sellerDetailsUnavailable?: boolean
  imageUrl?: string
  avatarUrl?: string
}

/** Minimal, navigable identity attached to a publicly eligible Shop Listing. */
export type ShopListingIdentity = {
  id: string
  shopName: string
  username: string
}

/** A current user's saved public Shop product and its safe navigation data. */
export type FavoriteShopProduct = {
  listing: Listing
  shop: ShopListingIdentity
}

export type FavoriteShopProducts = {
  items: FavoriteShopProduct[]
  shops: ShopListingIdentity[]
  page: number
  hasNextPage: boolean
  refreshAfterMs: number
}

export type PublicShop = {
  shop: ShopPreview
  listings: Listing[]
  page?: number
  hasNextPage?: boolean
  refreshAfterMs?: number
}

export type PublicShopQuery = {
  page?: number
  pageSize?: number
  search?: string
  categories?: string[]
  sort?:
    | 'newest'
    | 'price-high'
    | 'price-low'
    | 'highest-rated'
    | 'best-selling'
}
export type PublicShopDirectory = {
  shops: ShopPreview[]
  page: number
  hasNextPage: boolean
  refreshAfterMs: number
}
export type PublicShopResult =
  | { state: 'not_found' }
  | { state: 'unavailable' }
  | (PublicShop & { state: 'available' })
export type PublicShopProducts = {
  state: 'available'
  listings: Listing[]
  page: number
  hasNextPage: boolean
  refreshAfterMs: number
}
export type PublicShopListingResult =
  | { state: 'available'; listing: Listing; refreshAfterMs: number }
  | { state: 'not_found' }
  | { state: 'unavailable' }
