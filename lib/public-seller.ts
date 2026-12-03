import type { Listing } from '@/types/listing'
import type { PublicShopResult } from '@/types/shop'
import { parseResaleSellerDetails } from './resale-seller-details'
import type { ResaleSellerDetails } from './resale-seller-details'

// UUID routes stay stable; username aliases follow the existing username rules.
import { validUsername } from './auth-username'

export const publicSellerIdentifierPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function publicSellerPath(identifier: string) {
  if (
    !publicSellerIdentifierPattern.test(identifier) &&
    !validUsername(identifier)
  )
    throw new Error('Invalid public seller identifier')
  return `/seller/${identifier.toLowerCase()}`
}

export type PublicSellerListing = Listing

export type PublicSeller = {
  identifier: string
  username: string
  // Current canonical avatar API URL only; never a local blob or arbitrary URL.
  avatarUrl: string | null
  details?: ResaleSellerDetails
  detailsUnavailable?: boolean
  listings: PublicSellerListing[]
  page: number
  hasNextPage: boolean
}

/** Adapt the public seller projection to the existing storefront presentation.
 * No Shop identifier, membership, or Shop mutation authority is supplied.
 */
export async function readResaleStorefront(identifier: string, page: number, signal?: AbortSignal): Promise<PublicShopResult> {
  const response = await fetch(`/api/public-seller/${encodeURIComponent(identifier)}?page=${page}`, { signal, cache: 'no-store' })
  if (response.status === 404) return { state: 'not_found' }
  if (!response.ok) throw new Error('Unable to load seller details.')
  const seller: PublicSeller = await response.json()
  if (seller.identifier.toLowerCase() !== identifier.toLowerCase()) throw new Error('Seller identity mismatch.')
  let details: ResaleSellerDetails | undefined
  if (seller.details && !seller.detailsUnavailable) {
    try { details = parseResaleSellerDetails(seller.details) } catch { /* Keep listings; expose explicit detail error below. */ }
  }
  return {
    state: 'available',
    shop: {
      sellerProfileId: seller.identifier,
      username: seller.username,
      shopName: seller.username,
      category: 'Personal Seller',
      description: details?.about ?? '',
      about: details?.story ?? null,
      sellerDetailsUnavailable: !details,
      ...(details ? { emailVerified: details.emailVerified, uwoVerified: details.uwoVerified, memberSince: details.memberSince } : {}),
      ...(seller.avatarUrl ? { avatarUrl: seller.avatarUrl } : {}),
    },
    listings: seller.listings,
    page: seller.page,
    hasNextPage: seller.hasNextPage,
  }
}
