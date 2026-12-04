import { parseProductDestination } from '@/lib/product-destination'
import { stageProductDestination } from '@/lib/server/product-destination-service'
import { listingFulfillmentEnabled } from '@/lib/listing-fulfillment'
import { listingConditions, listingSorts } from '@/lib/listing-metadata'
import {
  ListingApiError,
  listingInputRecord,
  validateListingPatch,
  validateListingInput,
} from '@/lib/listing-validation'
import { isMarketFilterPair } from '@/lib/market-taxonomy'
import { removeListingImageObjects } from '@/lib/server/listing-image-storage'
import { requireMarketplaceUser } from '@/lib/server/marketplace-auth'
import { assertMeetingPlaceSelection } from '@/lib/server/places-service'
import { projectShopInventory } from '@/lib/server/shop-inventory-repository'
import { preparePublicTextSafety } from '@/lib/server/content-safety-review-write'
import {
  getPublicShopListing,
  getPublicShopProducts,
  publicShopListingProjection,
  shopListingIdentityProjection,
} from '@/lib/server/public-shop'
import type { ListingRow } from '@/lib/supabase/listing-mapper'
import { mapListing } from '@/lib/supabase/listing-mapper'
import type {
  MarketplaceClient,
  MarketplaceContext,
} from '@/lib/supabase/server'
import { createMarketplaceClient } from '@/lib/supabase/server'
import type {
  CreateListingInput,
  Listing,
  ListingQuery,
  OwnerListingQuery,
  UpdateListingInput,
} from '@/types/listing'
import type { FavoriteShopProducts } from '@/types/shop'

const selection: string =
  '*,profiles!listings_seller_id_fkey(id,display_name,uwo_email_verified),listing_images(id,path,slot,ready,storage_bucket)'
export const listingBucket = 'listing-images'
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type FavoriteShopProductsQuery = {
  page?: number
  pageSize?: number
  shopId?: string
  search?: string
  category?: string
  sort?: string
}

function favoriteShopProductsProjection(input: unknown): FavoriteShopProducts {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new ListingApiError(
      'Shop favorites are temporarily unavailable.',
      503
    )
  const result = input as Record<string, unknown>
  const { items, shops, page, hasNextPage, refreshAfterMs } = result
  if (
    !Array.isArray(items) ||
    !Array.isArray(shops) ||
    !Number.isSafeInteger(page) ||
    (page as number) < 1 ||
    typeof hasNextPage !== 'boolean' ||
    !Number.isSafeInteger(refreshAfterMs)
  )
    throw new ListingApiError(
      'Shop favorites are temporarily unavailable.',
      503
    )
  const projectItem = (value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new ListingApiError(
        'Shop favorites are temporarily unavailable.',
        503
      )
    const item = value as Record<string, unknown>
    return {
      listing: publicShopListingProjection(item.listing),
      shop: shopListingIdentityProjection(item.shop),
    }
  }
  return {
    items: items.map(projectItem),
    shops: shops.map(shopListingIdentityProjection),
    page: page as number,
    hasNextPage,
    refreshAfterMs: Math.max(100, Math.min(30000, refreshAfterMs as number)),
  }
}

export function databaseError(
  error: { code?: string; message?: string } | null
): void {
  if (!error) return
  if (error.message === 'Shop active product limit reached.')
    throw new ListingApiError(error.message, 409)
  if (error.message === 'Shop publishing requires an operating membership.')
    throw new ListingApiError(error.message, 403)
  if (error.message?.startsWith('Resale editing is '))
    throw new ListingApiError(error.message, 409)
  if (error.code === '42501')
    throw new ListingApiError(
      'You do not have permission to change this listing.',
      403
    )
  if (['23514', '22001', '22P02', 'P0001'].includes(error.code || ''))
    throw new ListingApiError(
      'The listing data did not pass database validation.'
    )
  throw new ListingApiError(
    'The marketplace database is unavailable or has not been set up.',
    503
  )
}

function fields(input: CreateListingInput) {
  return {
    title: input.title,
    description: input.description,
    price_cents: input.price,
    currency: input.currency,
    category: input.category,
    subcategory: input.subcategory,
    condition: input.condition || null,
    pickup_area: input.pickupArea ?? null,
    ...(listingFulfillmentEnabled() && {
      preferred_payment_mode: input.preferredPaymentMode ?? 'uu_pay',
      preferred_fulfillment: input.preferredFulfillment ?? 'ON_CAMPUS',
      meeting_area: input.meetingArea ?? null,
      meeting_location: input.meetingLocation?.label ?? null,
      meeting_location_provider: input.meetingLocation?.provider ?? null,
      meeting_place_id: input.meetingLocation?.placeId ?? null,
      meeting_location_detail: input.meetingLocationDetail ?? null,
      estimated_delivery_fee_cents: input.estimatedDeliveryFeeCents ?? 0,
      preferred_delivery_method: input.preferredDeliveryMethod ?? null,
    }),
    expected_image_count: input.expectedImageCount,
  }
}

async function ownerShopIdentity(
  client: ReturnType<typeof createMarketplaceClient>,
  ownerId: string
) {
  const { data, error } = await client
    .from('shops')
    .select('id,name,profiles!shops_owner_id_fkey(username)')
    .eq('owner_id', ownerId)
    .maybeSingle()
  databaseError(error)
  if (!data) return null
  const profile = Array.isArray(data.profiles)
    ? data.profiles[0]
    : data.profiles
  return shopListingIdentityProjection({
    id: data.id,
    shopName: data.name,
    username: profile?.username,
  })
}

function validateQuery(query: ListingQuery) {
  validateChannel(query.channel)
  const { page = 1, pageSize = 20 } = query
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    !Number.isSafeInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > 100
  )
    throw new ListingApiError(
      'Use a positive page and a page size between 1 and 100.'
    )
  for (const price of [query.minPrice, query.maxPrice]) {
    if (price !== undefined && (!Number.isSafeInteger(price) || price < 0))
      throw new ListingApiError(
        'Price bounds must be non-negative integer cents.'
      )
  }
  if (
    query.minPrice !== undefined &&
    query.maxPrice !== undefined &&
    query.minPrice > query.maxPrice
  )
    throw new ListingApiError('Minimum price must not exceed maximum price.')
  validatePlace(query.pickupArea)
  if (!isMarketFilterPair(query.category, query.subcategory))
    throw new ListingApiError('Choose a valid category/subcategory pair.')
  if (
    query.condition &&
    !listingConditions.some((item) => item.value === query.condition)
  )
    throw new ListingApiError('Invalid condition.')
  if (query.sort && !listingSorts.some((item) => item.value === query.sort))
    throw new ListingApiError('Invalid sort.')
  if (![undefined, 'available', 'sold'].includes(query.status))
    throw new ListingApiError('Invalid status.')
  return { page, pageSize }
}

async function publicShopRows(
  client: MarketplaceClient,
  query: ListingQuery,
  page: number,
  pageSize: number
) {
  if (
    query.status === 'sold' ||
    query.pickupArea ||
    query.condition ||
    query.subcategory ||
    query.minPrice !== undefined ||
    query.maxPrice !== undefined
  )
    throw new ListingApiError('Unsupported public Shop product filter.')
  return (
    await getPublicShopProducts(client, {
      page,
      pageSize,
      ...(query.search ? { search: query.search } : {}),
      ...(query.category ? { category: query.category } : {}),
      sort: query.sort || 'newest',
    })
  ).listings
}
export function createSupabaseListingsRepository(context: MarketplaceContext) {
  const client = createMarketplaceClient(context)
  const toListing = (row: unknown) =>
    mapListing(
      row as ListingRow,
      (path) =>
        client.storage.from(listingBucket).getPublicUrl(path).data.publicUrl
    )

  async function withOwnerDestination(listing: Listing): Promise<Listing> {
    if (!listing.preferredDeliveryArea)
      return { ...listing, preferredDestination: null }
    const { data, error } = await client.rpc(
      'marketplace_own_product_destination',
      { p_listing_id: listing.id }
    )
    databaseError(error)
    const destination = parseProductDestination(data)
    if (!destination?.placeId)
      throw new ListingApiError('Unable to load saved Destination.', 503)
    return { ...listing, preferredDestination: destination }
  }
  async function withOwnerShopIdentity(listing: Listing, ownerId: string) {
    listing = await withOwnerDestination(listing)
    if (listing.listingChannel !== 'shop') return listing
    const shop = await ownerShopIdentity(client, ownerId)
    const { data, error } = await client.rpc('marketplace_shop_inventory', {
      p_listing_id: listing.id,
      p_change: null,
    })
    // C2 deliberately skipped ambiguous legacy pending/reserved listings.
    // Keep those owner listings readable rather than fabricating a quantity.
    if (error?.code === '23514') return { ...listing, shop }
    databaseError(error)
    const inventory = projectShopInventory(data)
    return {
      ...listing,
      status: inventory.listingStatus ?? listing.status,
      shop,
      inventory,
      inventoryStatus: (inventory.availableQuantity <= 0
        ? 'out_of_stock'
        : inventory.lowStockThreshold > 0 &&
            inventory.availableQuantity <= inventory.lowStockThreshold
          ? 'low_stock'
          : 'in_stock') as NonNullable<Listing['inventoryStatus']>,
    }
  }

  async function readListing(
    id: string,
    publicOnly = true
  ): Promise<Listing | null> {
    await requireMarketplaceUser(client)
    if (!uuid.test(id)) return null
    let request = client
      .from('listings')
      .select<string, ListingRow>(selection)

      .eq('id', id)
    if (publicOnly) request = request.filter('published_at', 'not.is', 'null')
    const { data, error } = await request.maybeSingle()
    databaseError(error)
    if (publicOnly && (!data || data.listing_channel === 'shop')) {
      const result = await getPublicShopListing(client, id)
      if (result.state === 'unavailable')
        throw new ListingApiError('This shop is temporarily unavailable.', 404)
      return result.state === 'available' ? result.listing : null
    }
    return data ? toListing(data) : null
  }

  async function owned(id: string) {
    const user = await requireMarketplaceUser(client)
    const listing = await readListing(id, false)
    if (!listing) throw new ListingApiError('Listing not found.', 404)
    if (listing.seller.id !== user.id)
      throw new ListingApiError('You can only manage your own listings.', 403)
    return withOwnerShopIdentity(listing, user.id)
  }

  async function getListings(
    query: ListingQuery = {},
    favoriteUserId: string | undefined = undefined
  ) {
    await requireMarketplaceUser(client)
    const { page, pageSize } = validateQuery(query)
    if (query.channel === 'shop' && !favoriteUserId) {
      return publicShopRows(client, query, page, pageSize)
    }
    let request = client
      .from('listings')
      .select<string, ListingRow>(
        favoriteUserId
          ? `${selection},listing_favorites!inner(user_id)`
          : selection
      )

      .filter('published_at', 'not.is', 'null')
    if (favoriteUserId)
      request = request
        .eq('listing_favorites.user_id', favoriteUserId)
        .eq('status', 'available')
    if (query.channel) request = request.eq('listing_channel', query.channel)
    else if (!favoriteUserId) request = request.eq('listing_channel', 'resale')
    if (query.pickupArea) request = request.eq('pickup_area', query.pickupArea)
    if (query.category) request = request.eq('category', query.category)
    if (query.subcategory)
      request = request.eq('subcategory', query.subcategory)
    if (query.condition) request = request.eq('condition', query.condition)
    request = request.eq('status', query.status || 'available')
    if (query.minPrice !== undefined)
      request = request.gte('price_cents', query.minPrice)
    if (query.maxPrice !== undefined)
      request = request.lte('price_cents', query.maxPrice)
    if (query.search?.trim())
      request = request.ilike(
        'search_text',
        `%${query.search
          .trim()
          .slice(0, 200)
          .replace(/[\\%_]/g, '\\$&')}%`
      )
    if (query.sort === 'price-low' || query.sort === 'price-high')
      request = request.order('price_cents', {
        ascending: query.sort === 'price-low',
      })
    const { data, error } = await request
      .order('created_at', { ascending: false })
      .order('id')
      .range((page - 1) * pageSize, page * pageSize - 1)
    databaseError(error)
    return (data || []).map(toListing)
  }

  return {
    async createShopListing(input: CreateListingInput, actionId: string) {
      const user = await requireMarketplaceUser(client)
      if (!uuid.test(actionId))
        throw new ListingApiError('A valid creation action ID is required.')
      const metadata = listingInputRecord(input)
      const allowed = [
        'title',
        'description',
        'price',
        'currency',
        'category',
        'subcategory',
        'condition',
        'pickupArea',
        'preferredFulfillment',
        'meetingArea',
        'preferredPaymentMode',
        'meetingLocation',
        'meetingLocationDetail',
        'estimatedDeliveryFeeCents',
        'preferredDeliveryMethod',
        'preferredDestination',
        'expectedImageCount',
        'photoUrls',
      ]
      if (Object.keys(metadata).some((key) => !allowed.includes(key)))
        throw new ListingApiError('Only product metadata is accepted.')
      const validated = validateListingInput(metadata)
      await assertMeetingPlaceSelection(
        validated.preferredFulfillment ?? 'ON_CAMPUS',
        validated.meetingArea,
        validated.meetingLocation
      )
      if (validated.photoUrls.length)
        throw new ListingApiError('Upload images after creating the listing.')
      const destination = await stageProductDestination(
        validated.preferredDestination,
        user.id
      )
      const { data, error } = await client.rpc(
        'marketplace_create_shop_listing',
        {
          p_client_action_id: actionId,
          p_input: {
            ...fields(validated),
            ...destination,
            preferred_payment_mode: validated.preferredPaymentMode,
            preferred_fulfillment: validated.preferredFulfillment,
            meeting_area: validated.meetingArea,
            meeting_location: validated.meetingLocation?.label,
            meeting_location_provider:
              validated.meetingLocation?.provider ?? null,
            meeting_place_id: validated.meetingLocation?.placeId ?? null,
            meeting_location_detail: validated.meetingLocationDetail,
            estimated_delivery_fee_cents:
              validated.estimatedDeliveryFeeCents ?? 0,
            preferred_delivery_method:
              validated.preferredDeliveryMethod ?? null,
          },
        }
      )
      if (error?.code === '23505')
        throw new ListingApiError('Conflicting product creation retry.', 409)
      databaseError(error)
      if (data !== actionId)
        throw new ListingApiError('Unable to confirm Shop draft.', 503)
      return owned(actionId)
    },
    getListing: (id: string) => readListing(id),
    getCreationListing: owned,
    async findImportListing(channel: 'resale' | 'shop', actionId: string) {
      const user = await requireMarketplaceUser(client)
      if (!uuid.test(actionId))
        throw new ListingApiError('Invalid import action ID.')
      const { data, error } = await client
        .from('listings')
        .select<string, ListingRow>(selection)
        .eq('seller_id', user.id)
        .eq('listing_channel', channel)
        .eq(channel === 'shop' ? 'id' : 'import_action_id', actionId)
        .maybeSingle()
      databaseError(error)
      return data ? toListing(data) : null
    },
    getListings,
    async getFavoriteListings(query: ListingQuery = {}) {
      const user = await requireMarketplaceUser(client)
      return getListings({ ...query, status: 'available' }, user.id)
    },
    async getFavoriteShopProducts(
      query: FavoriteShopProductsQuery = {}
    ): Promise<FavoriteShopProducts> {
      await requireMarketplaceUser(client)
      const page = query.page ?? 1
      const pageSize = query.pageSize ?? 20
      if (
        !Number.isSafeInteger(page) ||
        page < 1 ||
        !Number.isSafeInteger(pageSize) ||
        pageSize < 1 ||
        pageSize > 100 ||
        (query.shopId !== undefined && !uuid.test(query.shopId)) ||
        (query.search !== undefined &&
          (typeof query.search !== 'string' || query.search.length > 200)) ||
        (query.category !== undefined &&
          (typeof query.category !== 'string' ||
            query.category.length > 120)) ||
        (query.sort !== undefined &&
          !['newest', 'name', 'price-asc', 'price-desc'].includes(query.sort))
      )
        throw new ListingApiError('Invalid Shop favorites query.')
      const { data, error } = await client.rpc(
        'marketplace_favorite_shop_products',
        {
          p_query: {
            page,
            pageSize,
            ...(query.shopId ? { shopId: query.shopId } : {}),
            ...(query.search?.trim() ? { search: query.search.trim() } : {}),
            ...(query.category ? { category: query.category } : {}),
            ...(query.sort && query.sort !== 'newest'
              ? { sort: query.sort }
              : {}),
          },
        }
      )
      databaseError(error)
      return favoriteShopProductsProjection(data)
    },
    async favoriteState(id: string) {
      if (!uuid.test(id)) throw new ListingApiError('Invalid listing ID.')
      const user = await requireMarketplaceUser(client)
      const { data, error } = await client
        .from('listing_favorites')
        .select('listing_id')
        .eq('user_id', user.id)
        .eq('listing_id', id)
        .maybeSingle()
      databaseError(error)
      return { favorited: Boolean(data) }
    },
    async setFavorite(id: string, enabled: boolean) {
      const user = await requireMarketplaceUser(client)
      if (!uuid.test(id)) throw new ListingApiError('Invalid listing ID.')
      if (!enabled) {
        const { error } = await client
          .from('listing_favorites')
          .delete()
          .eq('user_id', user.id)
          .eq('listing_id', id)
        databaseError(error)
        return { favorited: false }
      }
      const listing = await readListing(id)
      if (
        !listing ||
        listing.status !== 'available' ||
        listing.seller.id === user.id
      )
        throw new ListingApiError(
          'Only another seller?s published available listing can be favorited.'
        )
      const { error } = await client
        .from('listing_favorites')
        .insert({ user_id: user.id, listing_id: id })
      if (error?.code !== '23505') databaseError(error)
      return { favorited: true }
    },
    async finalizeListing(id: string) {
      const user = await requireMarketplaceUser(client)
      if (!uuid.test(id)) throw new ListingApiError('Invalid listing ID.')
      const draft = await owned(id)
      await preparePublicTextSafety(client, user.id, [
        {
          surface: 'listing_text',
          subjectKey: `${id.toLowerCase()}:public_text`,
          text: `${draft.title}\n${draft.description}`,
        },
      ])
      const { error } = await client.rpc('marketplace_finalize_listing', {
        listing_id: id,
      })
      databaseError(error)
      const listing = await readListing(id, false)
      if (!listing)
        throw new ListingApiError('Unable to confirm publication.', 503)
      return withOwnerDestination(listing)
    },
    async abandonListing(id: string) {
      await owned(id)
      const { data: images, error: imageError } = await client
        .from('listing_images')
        .select('path,storage_bucket')
        .eq('listing_id', id)
      databaseError(imageError)
      // Atomic predicate: a lost finalize response must never delete a published listing.
      const { data, error } = await client
        .from('listings')
        .delete()
        .eq('id', id)
        .is('published_at', null)
        .select('id')
        .maybeSingle()
      databaseError(error)
      if (!data)
        throw new ListingApiError(
          'Listing was already published; cleanup refused.',
          409
        )
      if (images?.length) {
        const cleanupError = await removeListingImageObjects(client, images)
        if (cleanupError)
          throw new ListingApiError(
            'Unpublished row removed; storage cleanup requires retry.',
            503
          )
      }
    },
    async getMyListings(query: OwnerListingQuery = {}) {
      validateChannel(query.channel)
      const user = await requireMarketplaceUser(client)
      let request = client
        .from('listings')
        .select<string, ListingRow>(selection)
        .eq('seller_id', user.id)
        .filter('published_at', 'not.is', 'null')
      if (query.channel) request = request.eq('listing_channel', query.channel)
      if (query.channel === 'shop') request = request.is('archived_at', null)
      else if (!query.channel)
        request = request.or('listing_channel.neq.shop,archived_at.is.null')
      const { data, error } = await request.order('created_at', {
        ascending: false,
      })
      databaseError(error)
      const listings = (data || []).map(toListing)
      return Promise.all(
        listings.map((listing) => withOwnerShopIdentity(listing, user.id))
      )
    },
    async createListing(input: CreateListingInput, importActionId?: string) {
      const user = await requireMarketplaceUser(client)
      if (importActionId && !uuid.test(importActionId))
        throw new ListingApiError('A valid import action ID is required.')
      const validated = validateListingInput(input)
      await assertMeetingPlaceSelection(
        validated.preferredFulfillment ?? 'ON_CAMPUS',
        validated.meetingArea,
        validated.meetingLocation
      )
      if (validated.photoUrls.length)
        throw new ListingApiError('Upload images after creating the listing.')
      if (importActionId) {
        const { data: existing, error: existingError } = await client
          .from('listings')
          .select<string, ListingRow>(selection)
          .eq('import_action_id', importActionId)
          .maybeSingle()
        databaseError(existingError)
        if (existing) return toListing(existing)
      }
      const destination = await stageProductDestination(
        validated.preferredDestination,
        user.id
      )
      const { data, error } = await client
        .from('listings')
        .insert({
          ...fields(validated),
          ...destination,
          ...(importActionId && { import_action_id: importActionId }),
        })
        .select<string, ListingRow>(selection)
        .single()
      databaseError(error)
      return toListing(data)
    },
    async updateListing(id: string, input: UpdateListingInput) {
      const listing = await owned(id)
      if (!listing.publishedAt || listing.status !== 'available')
        throw new ListingApiError(
          'Only published available listings can be edited.'
        )
      const patch = validateListingPatch(input)
      const merged = { ...listing, ...patch, photoUrls: [] }
      if (patch.condition === null) delete merged.condition
      const editable: Record<string, unknown> = { ...merged }
      delete editable.listingChannel
      const validated = validateListingInput(editable, listing)
      await assertMeetingPlaceSelection(
        validated.preferredFulfillment ?? 'ON_CAMPUS',
        validated.meetingArea,
        validated.meetingLocation
      )
      if (
        validated.title !== listing.title ||
        validated.description !== listing.description
      )
        await preparePublicTextSafety(client, listing.seller.id, [
          {
            surface: 'listing_text',
            subjectKey: `${id.toLowerCase()}:public_text`,
            text: `${validated.title}\n${validated.description}`,
          },
        ])
      const destinationChanged =
        JSON.stringify(validated.preferredDestination ?? null) !==
        JSON.stringify(listing.preferredDestination ?? null)
      const destination = destinationChanged
        ? await stageProductDestination(
            validated.preferredDestination,
            listing.seller.id
          )
        : {}
      const { data, error } = await client
        .from('listings')
        .update({
          ...destination,
          title: validated.title,
          description: validated.description,
          price_cents: validated.price,
          condition: validated.condition || null,
          pickup_area: validated.pickupArea ?? null,
          ...(listingFulfillmentEnabled() && {
            preferred_payment_mode: validated.preferredPaymentMode,
            preferred_fulfillment: validated.preferredFulfillment,
            meeting_area: validated.meetingArea,
            meeting_location: validated.meetingLocation?.label ?? null,
            meeting_location_provider:
              validated.meetingLocation?.provider ?? null,
            meeting_place_id: validated.meetingLocation?.placeId ?? null,
            meeting_location_detail: validated.meetingLocationDetail ?? null,
            estimated_delivery_fee_cents:
              validated.estimatedDeliveryFeeCents ?? 0,
            preferred_delivery_method:
              validated.preferredDeliveryMethod ?? null,
          }),
        })
        .eq('id', id)
        .select<string, ListingRow>(selection)
        .maybeSingle()
      databaseError(error)
      if (!data)
        throw new ListingApiError(
          'Listing not found or no longer owned by you.',
          404
        )
      return {
        ...(await withOwnerDestination(toListing(data))),
        ...(listing.listingChannel === 'shop' ? { shop: listing.shop } : {}),
      }
    },
    async markListingSold(id: string) {
      const listing = await owned(id)
      if (!listing.publishedAt)
        throw new ListingApiError('Publish before marking a listing sold.')
      const { data, error } = await client
        .from('listings')
        .update({ status: 'sold' })
        .eq('id', id)
        .select<string, ListingRow>(selection)
        .maybeSingle()
      databaseError(error)
      if (!data) throw new ListingApiError('Listing not found.', 404)
      return {
        ...toListing(data),
        ...(listing.listingChannel === 'shop'
          ? {
              shop: listing.shop,
              inventory: listing.inventory
                ? { ...listing.inventory, listingStatus: 'sold' as const }
                : undefined,
              inventoryStatus: listing.inventoryStatus,
            }
          : {}),
      }
    },
    async deleteListing(id: string) {
      const listing = await owned(id)
      if (listing.listingChannel === 'shop') {
        const { error } = await client.rpc('marketplace_archive_shop_listing', {
          p_listing_id: id,
        })
        databaseError(error)
        return
      }
      const { data: images, error: imageError } = await client
        .from('listing_images')
        .select('path,storage_bucket')
        .eq('listing_id', id)
      databaseError(imageError)
      // Delete DB state first. Storage ownership is encoded in the path and remains valid.
      const { data, error } = await client
        .from('listings')
        .delete()
        .eq('id', id)
        .select('id')
        .maybeSingle()
      databaseError(error)
      if (!data) throw new ListingApiError('Listing not found.', 404)
      if (images?.length) {
        const cleanupError = await removeListingImageObjects(client, images)
        if (cleanupError)
          // eslint-disable-next-line no-console -- Identify failed storage cleanup for operators.
          console.warn(
            'Listing deleted; storage cleanup requires retry for listing',
            id
          )
      }
    },
  }
}

function validatePlace(pickupArea: unknown) {
  if (
    pickupArea !== undefined &&
    (typeof pickupArea !== 'string' ||
      !pickupArea.trim() ||
      pickupArea.length > 120)
  )
    throw new ListingApiError('Choose a valid pickup area/place.')
}

function validateChannel(channel: unknown) {
  if (channel !== undefined && channel !== 'resale' && channel !== 'shop')
    throw new ListingApiError('Choose a valid Listing channel.')
}
