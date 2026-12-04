import type { MarketplaceClient } from '@/lib/supabase/server'
import { requireMarketplaceUser } from '@/lib/server/marketplace-auth'

import { productDeliveryArea } from '@/lib/product-destination'
import { validUsername } from '@/lib/auth-username'
import { ListingApiError } from '@/lib/listing-validation'
import { parseMeetingLocation } from '@/lib/meeting-location'
import type { Listing } from '@/types/listing'
import type {
  ShopListingIdentity,
  PublicShopDirectory,
  PublicShopListingResult,
  PublicShopProducts,
  PublicShopQuery,
  PublicShopResult,
  ShopPreview,
} from '@/types/shop'

const unavailable = () =>
  new ListingApiError('Shop unavailable. Please retry.', 503)
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
type RecordValue = Record<string, unknown>
function record(value: unknown): RecordValue {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw unavailable()
  return value as RecordValue
}
function text(value: unknown): string {
  if (typeof value !== 'string') throw unavailable()
  return value
}
function number(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw unavailable()
  return value as number
}
function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw unavailable()
  return value
}
function publicTags(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 3) throw unavailable()
  return value.map((tag) => {
    const normalized = text(tag)
    if (!normalized || Array.from(normalized).length > 20) throw unavailable()
    return normalized
  })
}
function pageFields(value: RecordValue) {
  if (typeof value.hasNextPage !== 'boolean') throw unavailable()
  return {
    page: number(value.page),
    hasNextPage: value.hasNextPage,
    refreshAfterMs: Math.max(
      100,
      Math.min(30000, number(value.refreshAfterMs))
    ),
  }
}
export function shopProjection(input: unknown): ShopPreview {
  const s = record(input)
  if (
    !validUsername(s.username) ||
    !uuid.test(text(s.id)) ||
    !uuid.test(text(s.sellerProfileId))
  )
    throw unavailable()
  if (!['plus', 'pro'].includes(text(s.badgeTier))) throw unavailable()
  const image = (value: unknown) => {
    const result = text(value)
    if (
      !/^\/api\/(listing-media\/[0-9a-f-]{36}|profile\/avatar\/[0-9a-f-]{36})$/i.test(
        result
      )
    )
      throw unavailable()
    return result
  }
  return {
    id: s.id as string,
    sellerProfileId: s.sellerProfileId as string,
    username: s.username,
    shopName: text(s.shopName),
    category: text(s.category),
    description: text(s.description),
    about: s.about == null ? null : text(s.about),
    tags: s.tags == null ? [] : publicTags(s.tags),
    ...(s.memberSince ? { memberSince: text(s.memberSince) } : {}),
    ...(typeof s.emailVerified === 'boolean'
      ? { emailVerified: s.emailVerified }
      : {}),
    badgeTier: s.badgeTier as 'plus' | 'pro',
    ...(s.imageUrl ? { imageUrl: image(s.imageUrl) } : {}),
    ...(s.avatarUrl ? { avatarUrl: image(s.avatarUrl) } : {}),
  }
}

/** Validate the only Shop fields that a product favorite may use for navigation. */
export function shopListingIdentityProjection(
  input: unknown
): ShopListingIdentity {
  const shop = record(input)
  const id = text(shop.id)
  const username = text(shop.username)
  if (!uuid.test(id) || !validUsername(username)) throw unavailable()
  return { id, username, shopName: text(shop.shopName) }
}
export function publicShopListingProjection(input: unknown): Listing {
  const v = record(input)
  const seller = record(v.seller)
  if (
    !uuid.test(text(v.id)) ||
    !uuid.test(text(seller.id)) ||
    v.listingChannel !== 'shop' ||
    v.status !== 'available' ||
    v.currency !== 'CAD'
  )
    throw unavailable()
  const photos = list(v.photoUrls).map((url) => {
    if (!/^\/api\/listing-media\/[0-9a-f-]{36}$/i.test(text(url)))
      throw unavailable()
    return url as string
  })
  const meetingArea =
    v.meetingArea === 'ON_CAMPUS' || v.meetingArea === 'OTHER'
      ? v.meetingArea
      : null
  const meetingLocationDetail =
    typeof v.meetingLocationDetail === 'string'
      ? v.meetingLocationDetail.trim() || null
      : null
  if (meetingLocationDetail && meetingLocationDetail.length > 100)
    throw unavailable()
  const preferredPaymentMode = text(v.preferredPaymentMode)
  if (
    !['external', 'in_person', 'interac_etransfer', 'uu_pay'].includes(
      preferredPaymentMode
    )
  )
    throw unavailable()
  return {
    id: v.id as string,
    listingChannel: 'shop',
    title: text(v.title),
    description: text(v.description),
    price: number(v.price),
    currency: 'CAD',
    category: text(v.category) as Listing['category'],
    ...(typeof v.subcategory === 'string'
      ? { subcategory: text(v.subcategory) as Listing['subcategory'] }
      : {}),
    ...(v.condition
      ? { condition: text(v.condition) as Listing['condition'] }
      : {}),
    preferredPaymentMode:
      preferredPaymentMode as Listing['preferredPaymentMode'],
    preferredFulfillment: text(
      v.preferredFulfillment
    ) as Listing['preferredFulfillment'],
    meetingArea,
    meetingLocation: parseMeetingLocation(v.meetingLocation),
    meetingLocationDetail,
    estimatedDeliveryFeeCents: number(v.estimatedDeliveryFeeCents),
    preferredDeliveryMethod: v.preferredDeliveryMethod === 'courier' || v.preferredDeliveryMethod === 'seller_delivery' ? v.preferredDeliveryMethod : null,
    preferredDeliveryArea: productDeliveryArea(v.preferredDeliveryArea),
    ...(v.inventoryStatus === 'in_stock' ||
    v.inventoryStatus === 'low_stock' ||
    v.inventoryStatus === 'out_of_stock'
      ? { inventoryStatus: v.inventoryStatus }
      : {}),
    photoUrls: photos,
    status: 'available',
    seller: { id: seller.id as string, displayName: text(seller.displayName) },
    shop: shopListingIdentityProjection(v.shop),
    createdAt: text(v.createdAt),
    updatedAt: text(v.updatedAt),
    publishedAt: text(v.publishedAt),
  }
}
// Use the caller's verified cookie-backed identity; keep the existing bounded projections.
async function rpc(client: MarketplaceClient, name: string, args: RecordValue) {
  await requireMarketplaceUser(client)
  const { data, error } = await client.rpc(name, args)
  if (error) {
    if (['23514', '22P02'].includes(error.code))
      throw new ListingApiError('Invalid public Shop query.', 400)
    throw unavailable()
  }
  return record(data)
}
export async function getPublicShops(
  client: MarketplaceClient,
  query: PublicShopQuery = {}
): Promise<PublicShopDirectory> {
  const r = await rpc(client, 'marketplace_public_shops', { p_query: query })
  return { shops: list(r.shops).map(shopProjection), ...pageFields(r) }
}
export async function getPublicShop(
  client: MarketplaceClient,
  username: string,
  query: PublicShopQuery = {}
): Promise<PublicShopResult> {
  if (!validUsername(username)) return { state: 'not_found' }
  const r = await rpc(client, 'marketplace_public_shop', {
    p_username: username,
    p_query: query,
  })
  if (r.state === 'unavailable' || r.state === 'not_found')
    return { state: r.state }
  if (r.state !== 'available') throw unavailable()
  return {
    state: 'available',
    shop: shopProjection(r.shop),
    listings: list(r.listings).map(publicShopListingProjection),
    ...pageFields(r),
  }
}
export async function getPublicShopProducts(
  client: MarketplaceClient,
  query: PublicShopQuery & { username?: string; category?: string } = {}
): Promise<PublicShopProducts> {
  const r = await rpc(client, 'marketplace_public_shop_products', { p_query: query })
  if (r.state !== 'available')
    throw new ListingApiError('This shop is temporarily unavailable.', 404)
  return {
    state: 'available',
    listings: list(r.listings).map(publicShopListingProjection),
    ...pageFields(r),
  }
}
export async function getPublicShopListing(
  client: MarketplaceClient,
  id: string
): Promise<PublicShopListingResult> {
  if (!uuid.test(id)) return { state: 'not_found' }
  const r = await rpc(client, 'marketplace_public_shop_products', { p_query: { id } })
  if (r.state === 'unavailable' || r.state === 'not_found')
    return { state: r.state }
  if (r.state !== 'available') throw unavailable()
  return {
    state: 'available',
    listing: publicShopListingProjection(r.listing),
    refreshAfterMs: Math.max(100, Math.min(30000, number(r.refreshAfterMs))),
  }
}
