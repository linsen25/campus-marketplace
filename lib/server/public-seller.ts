import type { MarketplaceClient } from '@/lib/supabase/server'
import { requireMarketplaceUser } from '@/lib/server/marketplace-auth'

import { validUsername } from '@/lib/auth-username'
import { ListingApiError } from '@/lib/listing-validation'
import { profileAvatarProjection } from '@/lib/profile-avatar'
import { publicSellerIdentifierPattern } from '@/lib/public-seller'
import type { PublicSeller } from '@/lib/public-seller'
import { parseResaleSellerDetails } from '@/lib/resale-seller-details'
import type { ListingRow } from '@/lib/supabase/listing-mapper'
import { mapListing } from '@/lib/supabase/listing-mapper'

const defaultPageSize = 24

// Verified cookie-backed reads, with the original public field projection and
// explicit published/available/unarchived filters (also for the owner).
export async function getPublicSeller(
  client: MarketplaceClient,
  identifier: string,
  page = 1,
  pageSize: 15 | 24 = defaultPageSize,
  includeDetails = false
): Promise<PublicSeller | null> {
  if (pageSize !== 15 && pageSize !== 24) return null
  const uuid = publicSellerIdentifierPattern.test(identifier)
  if (!uuid && !validUsername(identifier)) return null
  if (!Number.isSafeInteger(page) || page < 1 || page > 1000) return null
  await requireMarketplaceUser(client)
  const profile = await client
    .from('profiles')
    .select('id,username,display_name,avatar_path')
    .eq(uuid ? 'id' : 'username_normalized', identifier.toLowerCase())
    .maybeSingle()
  if (profile.error) throw new ListingApiError('Seller page unavailable.', 503)
  if (!profile.data) return null
  const sellerProfile = profile.data
  const result = await client
    .from('listings')
    .select(
      'id,title,description,price_cents,currency,category,subcategory,condition,listing_channel,preferred_payment_mode,preferred_fulfillment,meeting_area,meeting_location,meeting_location_provider,meeting_place_id,meeting_location_detail,estimated_delivery_fee_cents,preferred_delivery_method,preferred_delivery_area,status,created_at,updated_at,published_at,listing_images(id,path,slot,ready,storage_bucket)'
    )
    .eq('seller_id', sellerProfile.id)
    .eq('listing_channel', 'resale')
    .eq('status', 'available')
    .is('archived_at', null)
    .not('published_at', 'is', null)
    .order('created_at', { ascending: false })
    .order('id')
    .range((page - 1) * pageSize, page * pageSize)
  if (result.error) throw new ListingApiError('Seller page unavailable.', 503)
  let details: Pick<PublicSeller, 'details' | 'detailsUnavailable'> = {}
  if (includeDetails) {
    try {
      const metadata = await client.rpc('marketplace_get_resale_seller_details', { p_seller: sellerProfile.id })
      if (metadata.error || !metadata.data) throw new Error('Seller details unavailable.')
      details = { details: parseResaleSellerDetails(metadata.data) }
    } catch {
      // Listing and avatar reads remain usable during an identity projection outage.
      // The Market renders this state with a retry, never false verification or fake text.
      details = { detailsUnavailable: true }
    }
  }
  return {
    ...details,
    identifier: sellerProfile.id,
    username: sellerProfile.username || 'UU seller',
    avatarUrl: profileAvatarProjection(
      sellerProfile.id,
      sellerProfile.avatar_path ?? null
    ).avatarUrl,
    page,
    hasNextPage: page < 1000 && result.data.length > pageSize,
    listings: result.data.slice(0, pageSize).map((row) => {
      const listing = mapListing(
        {
          ...row,
          profiles: {
            id: sellerProfile.id,
            display_name: sellerProfile.display_name,
          },
        } as ListingRow,
        (path) =>
          client.storage.from('listing-images').getPublicUrl(path).data
            .publicUrl
      )
      // Omit fields outside the public projection, including undefined SSR props.
      delete listing.pickupArea
      delete listing.expectedImageCount
      return listing
    }),
  }
}
