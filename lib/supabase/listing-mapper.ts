import { productDeliveryArea } from '@/lib/product-destination'
import { listingImageUrl } from '@/lib/listing-media'
import type { Listing, ListingPaymentMode } from '@/types/listing'

export type ListingRow = {
  id: string
  listing_channel: Listing['listingChannel']
  seller_id: string
  title: string
  description: string
  price_cents: number
  currency: 'CAD'
  category: Listing['category']
  subcategory: Listing['subcategory'] | null
  condition: Listing['condition'] | null
  pickup_area: string | null
  estimated_delivery_fee_cents?: number | null
  preferred_delivery_method?: Listing['preferredDeliveryMethod']
  preferred_delivery_area?: unknown
  preferred_payment_mode?: ListingPaymentMode
  preferred_fulfillment?: 'DELIVERY' | 'ON_CAMPUS'
  meeting_area?: 'ON_CAMPUS' | 'OTHER' | null
  meeting_location?: string | null
  meeting_location_provider?: 'google' | null
  meeting_place_id?: string | null
  meeting_location_detail?: string | null
  status: Listing['status']
  created_at: string
  updated_at: string
  published_at: string | null
  expected_image_count: number
  profiles: {
    id: string
    display_name: string
    uwo_email_verified?: boolean
  }
  listing_images: Array<{
    id?: string
    path: string
    slot: number
    ready: boolean
    storage_bucket?: string
  }>
}

export function mapListing(
  row: ListingRow,
  publicImageUrl: (path: string) => string
): Listing {
  return {
    id: row.id,
    listingChannel: row.listing_channel,
    title: row.title,
    description: row.description,
    price: row.price_cents,
    currency: row.currency,
    category: row.category,
    ...(row.subcategory ? { subcategory: row.subcategory } : {}),
    ...(row.condition ? { condition: row.condition } : {}),
    ...(row.pickup_area ? { pickupArea: row.pickup_area } : {}),
    estimatedDeliveryFeeCents: row.estimated_delivery_fee_cents ?? 0,
    preferredDeliveryMethod: row.preferred_delivery_method ?? null,
    preferredDeliveryArea: productDeliveryArea(row.preferred_delivery_area),
    preferredPaymentMode: row.preferred_payment_mode ?? 'uu_pay',
    preferredFulfillment: row.preferred_fulfillment ?? 'ON_CAMPUS',
    meetingArea: row.meeting_area ?? null,
    meetingLocation: row.meeting_location
      ? {
          label: row.meeting_location,
          ...(row.meeting_location_provider === 'google' && row.meeting_place_id
            ? { provider: 'google', placeId: row.meeting_place_id }
            : {}),
        }
      : null,
    meetingLocationDetail: row.meeting_location_detail ?? null,
    status: row.status,
    photoUrls: row.listing_images
      .filter((image) => image.ready)
      .sort((a, b) => a.slot - b.slot)
      .map((image) => listingImageUrl(image, publicImageUrl)),
    seller: {
      id: row.profiles.id,
      displayName: row.profiles.display_name,
      ...(row.profiles.uwo_email_verified === true
        ? { uwoEmailVerified: true }
        : {}),
    },
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    publishedAt: row.published_at,
    ...(typeof row.expected_image_count === 'number'
      ? { expectedImageCount: row.expected_image_count }
      : {}),
  }
}
