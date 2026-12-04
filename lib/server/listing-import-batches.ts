import { validateListingInput, ListingApiError } from '@/lib/listing-validation'
import { requireMarketplaceUser } from '@/lib/server/marketplace-auth'
import { createMarketplaceClient } from '@/lib/supabase/server'
import { createSupabaseListingsRepository } from '@/lib/server/supabase-listings-repository'
import { ContentSafetyManualReviewError } from '@/lib/server/content-safety-review-write'
import {
  importRemoteListingImages,
  validateImportImageUrl,
} from '@/lib/server/listing-import-remote-images'
import type { MarketplaceContext } from '@/lib/supabase/server'
import type { ListingChannel } from '@/types/listing'
import type { CreateListingInput } from '@/types/listing'
import type {
  ListingImportBatch,
  ListingImportRowInput,
} from '@/types/listing-import'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const maxRows = 100

type CreateBatchRequest = {
  channel: ListingChannel
  actionId: string
  rows: unknown
}

export async function createListingImportBatch(
  request: unknown,
  context: MarketplaceContext
): Promise<Pick<ListingImportBatch, 'batchId' | 'status' | 'rowCount'>> {
  const payload = parseRequest(request)
  const rows = normalizeRows(payload.rows, payload.channel)
  const client = createMarketplaceClient(context)
  await requireMarketplaceUser(client)
  const { data, error } = await client.rpc(
    payload.channel === 'shop'
      ? 'marketplace_create_shop_listing_import_batch'
      : 'marketplace_create_listing_import_batch',
    { p_channel: payload.channel, p_action_id: payload.actionId, p_rows: rows }
  )
  if (error) throw databaseError(error)
  return parseCreatedBatch(data)
}

export async function findShopImportDuplicates(
  rows: unknown,
  context: MarketplaceContext
): Promise<Record<number, string>> {
  const normalized = normalizeRows(rows, 'shop')
  const client = createMarketplaceClient(context)
  await requireMarketplaceUser(client)
  const { data, error } = await client.rpc(
    'marketplace_find_shop_import_duplicates',
    { p_rows: normalized }
  )
  if (error) throw databaseError(error)
  if (!Array.isArray(data))
    throw new ListingApiError('Unable to check duplicates.', 503)
  const result: Record<number, string> = {}
  for (const item of data) {
    if (!item || typeof item !== 'object') continue
    const value = item as Record<string, unknown>
    if (Number.isInteger(value.line) && typeof value.reason === 'string')
      result[value.line as number] = value.reason
  }
  return result
}

export async function getListingImportBatch(
  batchId: string,
  context: MarketplaceContext
): Promise<ListingImportBatch> {
  if (!uuid.test(batchId))
    throw new ListingApiError('Invalid listing import batch.')
  const client = createMarketplaceClient(context)
  await requireMarketplaceUser(client)
  const { data, error } = await client.rpc(
    'marketplace_get_listing_import_batch',
    {
      p_batch_id: batchId,
    }
  )
  if (error) throw databaseError(error)
  if (!data || typeof data !== 'object' || Array.isArray(data))
    throw new ListingApiError('Unable to load listing import batch.', 503)
  const result = data as Record<string, unknown>
  const channel = result.channel
  const status = result.status
  if (
    typeof result.batchId !== 'string' ||
    (channel !== 'shop' && channel !== 'resale') ||
    !isBatchStatus(status) ||
    !Number.isSafeInteger(result.rowCount)
  )
    throw new ListingApiError('Unable to load listing import batch.', 503)
  return {
    batchId: result.batchId,
    channel,
    status,
    rowCount: result.rowCount as number,
    ...(typeof result.createdAt === 'string'
      ? { createdAt: result.createdAt }
      : {}),
    ...(typeof result.updatedAt === 'string'
      ? { updatedAt: result.updatedAt }
      : {}),
  }
}

/** Creates, imports verified remote media, and publishes one DELIVERY row. */
export async function executeListingImportRow(
  batchId: string,
  line: number,
  context: MarketplaceContext
) {
  if (!uuid.test(batchId) || !Number.isSafeInteger(line) || line < 2)
    throw new ListingApiError('Invalid listing import row.')
  const client = createMarketplaceClient(context)
  const user = await requireMarketplaceUser(client)
  const { data, error } = await client.rpc(
    'marketplace_claim_listing_import_row',
    {
      p_batch_id: batchId,
      p_source_line: line,
    }
  )
  if (error) throw databaseError(error)
  if (!data || typeof data !== 'object')
    throw new ListingApiError('Unable to claim listing import row.', 503)
  const claimed = data as Record<string, unknown>
  if (claimed.state === 'created') return claimed
  if (claimed.state === 'pending_review') return claimed
  if (
    typeof claimed.actionId !== 'string' ||
    (claimed.channel !== 'shop' && claimed.channel !== 'resale') ||
    !claimed.input ||
    typeof claimed.input !== 'object'
  )
    throw new ListingApiError('Unable to claim listing import row.', 503)
  const row = claimed.input as ListingImportRowInput
  const input: CreateListingInput = {
    title: row.title,
    description: row.description,
    price: row.priceCents,
    currency: 'CAD' as const,
    category: row.category as CreateListingInput['category'],
    subcategory: row.subcategory as CreateListingInput['subcategory'],
    condition: row.condition as CreateListingInput['condition'],
    pickupArea: row.pickupArea,
    preferredFulfillment: row.fulfillment,
    preferredPaymentMode: row.paymentMethod,
    preferredDeliveryMethod: row.deliveryMethod,
    preferredDestination: row.destination,
    estimatedDeliveryFeeCents: row.estimatedDeliveryFeeCents,
    expectedImageCount: row.imageUrls.length,
    photoUrls: [],
  }
  let listingId: string | null = typeof claimed.listingId === 'string' ? claimed.listingId : null
  try {
    const repository = createSupabaseListingsRepository(context)
    const legacy = row.paymentMethod !== 'uu_pay' || !['courier', 'seller_delivery'].includes(row.deliveryMethod)
    const existing = legacy ? await repository.findImportListing(claimed.channel, claimed.actionId) : null
    if (legacy && listingId && existing?.id !== listingId)
      throw new ListingApiError('The existing import draft could not be verified.', 409)
    if (legacy && !existing)
      throw new ListingApiError('This legacy CSV row needs UU Pay and a delivery_method. Upload the corrected row using the current template.', 409)
    const listing = existing ?? (claimed.channel === 'shop'
        ? await repository.createShopListing(input, claimed.actionId)
        : await repository.createListing(input, claimed.actionId))
    listingId = listing.id
    // Persist the row-to-listing identity before the Shop-only inventory RPC.
    // That RPC intentionally fail-closes unless the claimed row already owns
    // this exact listing; preserving this record also lets a retry reuse the
    // original creation action rather than make a second product.
    const recorded = await client.rpc('marketplace_record_listing_import_row', {
      p_batch_id: batchId,
      p_source_line: line,
      p_listing_id: listing.id,
      p_error: null,
    })
    if (recorded.error) throw databaseError(recorded.error)
    if (claimed.channel === 'shop') {
      const inventory = await client.rpc(
        'marketplace_initialize_listing_import_inventory',
        { p_batch_id: batchId, p_source_line: line, p_listing_id: listing.id }
      )
      if (inventory.error) throw databaseError(inventory.error)
    }
    await importRemoteListingImages(client, listing.id, user.id, row.imageUrls)
    await repository.finalizeListing(listing.id)
    const completed = await client.rpc(
      'marketplace_complete_listing_import_row',
      {
        p_batch_id: batchId,
        p_source_line: line,
        p_listing_id: listing.id,
      }
    )
    if (completed.error) throw databaseError(completed.error)
    return { state: 'created', listingId: listing.id }
  } catch (cause) {
    if (cause instanceof ContentSafetyManualReviewError && listingId) {
      const held = await client.rpc(
        'marketplace_hold_listing_import_row_for_content_safety',
        {
          p_batch_id: batchId,
          p_source_line: line,
          p_listing_id: listingId,
        }
      )
      if (held.error) throw databaseError(held.error)
      if (!held.data || typeof held.data !== 'object')
        throw new ListingApiError('Unable to hold listing import for review.', 503)
      return { state: 'pending_review', listingId }
    }
    await client.rpc('marketplace_record_listing_import_row', {
      p_batch_id: batchId,
      p_source_line: line,
      p_listing_id: listingId,
      p_error:
        cause instanceof Error
          ? cause.message.slice(0, 1000)
          : 'Listing creation failed.',
    })
    throw cause
  }
}

export async function completeListingImportRow(
  batchId: string,
  line: number,
  listingId: string,
  context: MarketplaceContext
) {
  if (
    !uuid.test(batchId) ||
    !uuid.test(listingId) ||
    !Number.isSafeInteger(line)
  )
    throw new ListingApiError('Invalid listing import completion.')
  const client = createMarketplaceClient(context)
  await requireMarketplaceUser(client)
  const { data, error } = await client.rpc(
    'marketplace_complete_listing_import_row',
    { p_batch_id: batchId, p_source_line: line, p_listing_id: listingId }
  )
  if (error) throw databaseError(error)
  return data
}

function parseRequest(value: unknown): CreateBatchRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new ListingApiError('Provide a valid listing import request.')
  const input = value as Record<string, unknown>
  if (Object.keys(input).sort().join(',') !== 'actionId,channel,rows')
    throw new ListingApiError(
      'Provide only channel, action ID, and import rows.'
    )
  if (
    (input.channel !== 'shop' && input.channel !== 'resale') ||
    !uuid.test(String(input.actionId))
  )
    throw new ListingApiError('Provide a valid import channel and action ID.')
  return {
    channel: input.channel,
    actionId: input.actionId as string,
    rows: input.rows,
  }
}

function normalizeRows(
  value: unknown,
  channel: ListingChannel
): ListingImportRowInput[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > maxRows)
    throw new ListingApiError(`Import between 1 and ${maxRows} product rows.`)
  const seen = new Set<number>()
  return value.map((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry))
      throw new ListingApiError('Each import row must be an object.')
    const row = entry as Record<string, unknown>
    const allowed = [
      'line',
      'title',
      'description',
      'priceCents',
      'category',
      'subcategory',
      'condition',
      'fulfillment',
      'paymentMethod',
      'deliveryMethod',
      'destination',
      'pickupArea',
      'estimatedDeliveryFeeCents',
      'imageUrls',
      'quantity',
    ]
    if (Object.keys(row).some((key) => !allowed.includes(key)))
      throw new ListingApiError('Import rows contain unsupported fields.')
    if (
      !Number.isInteger(row.line) ||
      (row.line as number) < 2 ||
      seen.has(row.line as number)
    )
      throw new ListingApiError(
        'Import source lines must be unique CSV row numbers.'
      )
    seen.add(row.line as number)
    if (row.fulfillment !== 'DELIVERY')
      throw new ListingApiError(
        'Meeting imports require a verified Google Place and cannot be submitted yet.'
      )
    const imageUrls = normalizeImageUrls(row.imageUrls)
    if (
      channel !== 'shop' &&
      Object.prototype.hasOwnProperty.call(row, 'quantity')
    )
      throw new ListingApiError('Quantity is only supported for Shop imports.')
    const quantity = row.quantity === undefined ? 1 : row.quantity
    if (
      channel === 'shop' &&
      (!Number.isSafeInteger(quantity) ||
        (quantity as number) < 1 ||
        (quantity as number) > 10000)
    )
      throw new ListingApiError(
        'Shop quantity must be a whole number from 1 to 10,000.'
      )
    const validated = validateListingInput({
      title: row.title,
      description: row.description,
      price: row.priceCents,
      currency: 'CAD',
      category: row.category,
      subcategory: row.subcategory,
      condition: row.condition,
      pickupArea: row.pickupArea,
      preferredFulfillment: row.fulfillment,
      preferredPaymentMode: row.paymentMethod,
      preferredDeliveryMethod: row.deliveryMethod,
      preferredDestination: row.destination,
      estimatedDeliveryFeeCents: row.estimatedDeliveryFeeCents,
      expectedImageCount: imageUrls.length,
      photoUrls: [],
    })
    if (channel === 'shop' && validated.condition !== 'new')
      throw new ListingApiError('Shop products must use the New condition.')
    const paymentMethod = validated.preferredPaymentMode
    if (paymentMethod !== 'uu_pay')
      throw new ListingApiError('Delivery requires UU Pay.')
    const deliveryMethod = validated.preferredDeliveryMethod
    if (deliveryMethod !== 'courier' && deliveryMethod !== 'seller_delivery')
      throw new ListingApiError('Choose a delivery method.')
    return {
      line: row.line as number,
      title: validated.title,
      description: validated.description,
      priceCents: validated.price,
      category: validated.category,
      ...(validated.subcategory ? { subcategory: validated.subcategory } : {}),
      condition: validated.condition || (channel === 'shop' ? 'new' : 'good'),
      fulfillment: 'DELIVERY',
      paymentMethod,
      deliveryMethod,
      ...(validated.preferredDestination ? {destination:validated.preferredDestination} : {}),
      ...(validated.pickupArea ? { pickupArea: validated.pickupArea } : {}),
      estimatedDeliveryFeeCents: validated.estimatedDeliveryFeeCents || 0,
      imageUrls,
      ...(channel === 'shop' ? { quantity: quantity as number } : {}),
    }
  })
}

function normalizeImageUrls(value: unknown): string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 6)
    throw new ListingApiError(
      'Each imported product needs one to six image URLs.'
    )
  return value.map((url) => validateImportImageUrl(url))
}

function parseCreatedBatch(
  value: unknown
): Pick<ListingImportBatch, 'batchId' | 'status' | 'rowCount'> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new ListingApiError('Unable to create listing import batch.', 503)
  const result = value as Record<string, unknown>
  if (
    typeof result.batchId !== 'string' ||
    !isBatchStatus(result.status) ||
    !Number.isSafeInteger(result.rowCount)
  )
    throw new ListingApiError('Unable to create listing import batch.', 503)
  return {
    batchId: result.batchId,
    status: result.status,
    rowCount: result.rowCount as number,
  }
}

function isBatchStatus(value: unknown): value is ListingImportBatch['status'] {
  return (
    typeof value === 'string' &&
    [
      'awaiting_media',
      'ready_to_create',
      'processing',
      'completed',
      'failed',
      'cancelled',
    ].includes(value)
  )
}

function databaseError(error: { code?: string; message?: string }) {
  if (error.code === '42501') {
    if (error.message === 'Verified account required.')
      return new ListingApiError(
        'Confirm your account email before importing products.',
        403
      )
    if (error.message === 'Owned Shop required.')
      return new ListingApiError(
        'An approved Shop operator account is required to import Shop products.',
        403
      )
    if (error.message === 'Owned Shop import row required.')
      return new ListingApiError(
        'This Shop import row could not be linked to its product. Retry the row.',
        403
      )
    return new ListingApiError(
      'You do not have permission to create this import batch.',
      403
    )
  }
  if (['23505', '23514', '22001', '22P02'].includes(error.code || ''))
    return new ListingApiError(
      error.message || 'The listing import data is invalid.',
      409
    )
  return new ListingApiError('Listing import storage is unavailable.', 503)
}
