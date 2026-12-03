import { parseProductDestination } from '@/lib/product-destination'
import { listingConditions } from '@/lib/listing-metadata'
import {
  isMarketCategory,
  isMarketPair,
  isMarketSubcategory,
} from '@/lib/market-taxonomy'
import { parseMeetingLocation } from '@/lib/meeting-location'
import type { CreateListingInput, Listing, ListingPaymentMode } from '@/types/listing'

const listingPaymentModes: readonly ListingPaymentMode[] = [
  'uu_pay',
  'external',
  'in_person',
  'interac_etransfer',
]

export const listingLimits = {
  title: 120,
  description: 5000,
  pickupArea: 120,
  photos: 6,
  meetingLocationDetail: 100,
}

export class ListingApiError extends Error {
  constructor(message: string, public status: number = 400) {
    super(message)
    this.name = 'ListingApiError'
  }
}

export function listingInputRecord(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ListingApiError('Provide valid listing fields.')
  }
  return input as Record<string, unknown>
}

export function validateListingInput(input: unknown, existing?: Listing): CreateListingInput {
  const data = listingInputRecord(input)
  rejectClientChannel(data)
  const title = typeof data.title === 'string' ? data.title.trim() : ''
  const description =
    typeof data.description === 'string' ? data.description.trim() : ''
  const pickupArea = validateLegacyPickupArea(data.pickupArea)
  const preferredFulfillment = validatePreferredFulfillment(
    data.preferredFulfillment
  )
  if (
    data.preferredPaymentMode !== undefined &&
    !listingPaymentModes.includes(
      data.preferredPaymentMode as ListingPaymentMode
    )
  )
    throw new ListingApiError('Choose a valid payment preference.')
  const preferredPaymentMode = (data.preferredPaymentMode ??
    'uu_pay') as ListingPaymentMode
  let preferredDestination
  try { preferredDestination = preferredFulfillment === 'DELIVERY' ? parseProductDestination(data.preferredDestination) : null }
  catch (error) { throw new ListingApiError(error instanceof Error ? error.message : 'Invalid Destination.') }
  const preferredDeliveryMethod = preferredFulfillment === 'DELIVERY'
    ? data.preferredDeliveryMethod || null : null
  if (preferredDeliveryMethod !== null && preferredDeliveryMethod !== 'courier' && preferredDeliveryMethod !== 'seller_delivery')
    throw new ListingApiError('Choose Courier or Seller delivery.')
  // Old published preferences remain readable and may be left unchanged for price-only edits.
  const unchangedLegacy = existing?.preferredFulfillment === 'DELIVERY' &&
    preferredFulfillment === 'DELIVERY' &&
    preferredPaymentMode === existing.preferredPaymentMode &&
    preferredDeliveryMethod === (existing.preferredDeliveryMethod ?? null) &&
    (data.estimatedDeliveryFeeCents ?? 0) === (existing.estimatedDeliveryFeeCents ?? 0) &&
    JSON.stringify(preferredDestination) === JSON.stringify(existing.preferredDestination ?? null)
  if (preferredFulfillment === 'DELIVERY' && !unchangedLegacy) {
    if (preferredPaymentMode !== 'uu_pay')
      throw new ListingApiError('Delivery requires UU Pay.')
    if (!preferredDeliveryMethod)
      throw new ListingApiError('Choose a preferred delivery method.')
  }
  const meetingArea = validateMeetingArea(
    data.meetingArea,
    preferredFulfillment
  )
  const meetingLocation = requireMeetingLocation(
    data.meetingLocation,
    preferredFulfillment
  )
  const meetingLocationDetail = validateMeetingLocationDetail(
    data.meetingLocationDetail,
    preferredFulfillment
  )
  const estimatedDeliveryFeeCents = validateDeliveryEstimate(
    data.estimatedDeliveryFeeCents
  )
  if (!title || title.length > listingLimits.title) {
    throw new ListingApiError(
      `Title is required and must be at most ${listingLimits.title} characters.`
    )
  }
  if (
    typeof data.description !== 'string' ||
    description.length > listingLimits.description
  ) {
    throw new ListingApiError(
      `Description must be at most ${listingLimits.description} characters.`
    )
  }
  if (
    typeof data.price !== 'number' ||
    !Number.isSafeInteger(data.price) ||
    data.price < 0
  ) {
    throw new ListingApiError('Price must be non-negative integer cents.')
  }
  if (data.currency !== 'CAD')
    throw new ListingApiError('Currency must be CAD.')
  const { category, subcategory } = requireListingTaxonomy(data)
  const condition = listingConditions.find(
    (item) => item.value === data.condition
  )?.value
  if (data.condition !== undefined && !condition) {
    throw new ListingApiError(
      'Choose a valid condition or leave it unspecified.'
    )
  }
  if (
    !Array.isArray(data.photoUrls) ||
    data.photoUrls.length > listingLimits.photos
  ) {
    throw new ListingApiError(`Use at most ${listingLimits.photos} photo URLs.`)
  }
  const photoUrls = data.photoUrls.map((photo: unknown) => {
    if (typeof photo !== 'string' || photo.length > 2048)
      throw new ListingApiError('Invalid image reference.')
    return photo
  })

  const expectedImageCount = requireExpectedImageCount(data.expectedImageCount)

  return {
    expectedImageCount,
    title,
    description,
    price: data.price,
    currency: 'CAD',
    category,
    subcategory,
    ...(condition ? { condition } : {}),
    pickupArea,
    meetingArea,
    meetingLocation,
    meetingLocationDetail,
    estimatedDeliveryFeeCents,
    preferredDeliveryMethod,
    ...(preferredDestination || data.preferredDestination !== undefined ? {preferredDestination} : {}),
    preferredPaymentMode,
    preferredFulfillment: preferredFulfillment as 'DELIVERY' | 'ON_CAMPUS',
    photoUrls: Array.from(new Set(photoUrls)),
  }
}
function rejectClientChannel(data: Record<string, unknown>) {
  if ('listingChannel' in data || 'listing_channel' in data)
    throw new ListingApiError(
      'Listing channel cannot be supplied by the client.'
    )
}

function requireMeetingLocation(
  value: unknown,
  fulfillment: 'DELIVERY' | 'ON_CAMPUS'
) {
  if (fulfillment === 'DELIVERY') return null
  let location
  try {
    location = parseMeetingLocation(value)
  } catch {
    throw new ListingApiError('Check the Meeting location.')
  }
  if (!location?.provider || !location.placeId)
    throw new ListingApiError(
      'Choose a suggested Google Place for the meeting.'
    )
  return location
}
function validateMeetingArea(
  value: unknown,
  fulfillment: 'DELIVERY' | 'ON_CAMPUS'
) {
  if (fulfillment === 'DELIVERY') return null
  if (value !== 'ON_CAMPUS' && value !== 'OTHER')
    throw new ListingApiError('Choose an on-campus or other meeting area.')
  return value
}
function validateMeetingLocationDetail(
  value: unknown,
  fulfillment: 'DELIVERY' | 'ON_CAMPUS'
) {
  if (fulfillment === 'DELIVERY') return null
  if (value === undefined || value === null) return null
  if (typeof value !== 'string')
    throw new ListingApiError('Check the Location detail.')
  const detail = value.trim()
  if (detail.length > listingLimits.meetingLocationDetail)
    throw new ListingApiError(
      `Location detail must be at most ${listingLimits.meetingLocationDetail} characters.`
    )
  return detail || null
}
function validateDeliveryEstimate(value: unknown): number {
  const cents = value ?? 0
  if (typeof cents !== 'number' || !Number.isSafeInteger(cents) || cents < 0)
    throw new ListingApiError(
      'Estimated delivery fee must be non-negative integer cents.'
    )
  return cents
}
function validateLegacyPickupArea(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.trim().length > listingLimits.pickupArea
  )
    throw new ListingApiError(
      `Legacy pickup area must be at most ${listingLimits.pickupArea} characters when supplied.`
    )
  return value.trim()
}
function validatePreferredFulfillment(
  value: unknown
): 'DELIVERY' | 'ON_CAMPUS' {
  if (value === undefined) return 'ON_CAMPUS'
  if (value !== 'DELIVERY' && value !== 'ON_CAMPUS')
    throw new ListingApiError('Choose Meeting or Delivery.')
  return value
}

export function validateListingPatch(input: unknown): Record<string, unknown> {
  const patch = listingInputRecord(input)
  const allowed = [
    'title',
    'description',
    'price',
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
  ]
  if (Object.keys(patch).some((key) => !allowed.includes(key)))
    throw new ListingApiError(
      'Only title, price, description, condition, and pickup area may be changed; category and subcategory are locked. Use image actions for photos.'
    )
  return patch
}

function requireListingTaxonomy(data: Record<string, unknown>) {
  const { category, subcategory } = data
  if (!isMarketCategory(category))
    throw new ListingApiError('Choose a marketplace category.')
  if (subcategory === undefined || subcategory === null || subcategory === '')
    return { category, subcategory: undefined }
  if (!isMarketSubcategory(subcategory))
    throw new ListingApiError('Choose a marketplace subcategory.')
  if (!isMarketPair(category, subcategory))
    throw new ListingApiError(
      'Selected subcategory does not belong to this category.'
    )
  return { category, subcategory }
}

function requireExpectedImageCount(value: unknown): number {
  const expectedImageCount = value
  if (
    typeof expectedImageCount !== 'number' ||
    !Number.isInteger(expectedImageCount) ||
    expectedImageCount < 1 ||
    expectedImageCount > listingLimits.photos
  )
    throw new ListingApiError('Expected image count must be between 1 and 6.')
  return expectedImageCount
}
