import { ListingApiError } from '@/lib/listing-validation'
import { guardPlacesRate, searchPlaces } from '@/lib/server/places-service'
import type { InternalPlaceDetails } from '@/lib/server/places-service'
import { deliveryContactError } from '@/lib/delivery-destination'
import { normalizeMeetingLabel } from '@/lib/meeting-location'
import type { StoredDeliverySelection } from '@/lib/delivery-destination'

export async function verifyDeliverySelection(value: unknown, actor: string): Promise<StoredDeliverySelection> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ListingApiError('Choose a valid delivery address.')
  const v = value as Record<string, unknown>
  if (Object.keys(v).some(k => !['placeId','unit','recipientName','phone','instructions'].includes(k)) || typeof v.placeId !== 'string' || !/^[A-Za-z0-9_-]{6,256}$/.test(v.placeId) || typeof v.unit !== 'string' || v.unit.length > 80 || /[\u0000-\u001f\u007f]/.test(v.unit)) throw new ListingApiError('Choose a valid delivery address and unit.')
  if (typeof v.recipientName !== 'string' || typeof v.phone !== 'string' || typeof v.instructions !== 'string') throw new ListingApiError('Enter recipient and delivery contact details.')
  const error = deliveryContactError(v.recipientName, v.phone, v.instructions)
  if (error) throw new ListingApiError(error)
  guardPlacesRate(actor)
  const place = await searchPlaces('details', v.placeId, crypto.randomUUID(), fetch, false, true) as InternalPlaceDetails
  if (!place.deliveryAddress || place.placeId !== v.placeId) throw new ListingApiError('Choose a complete Canadian street address.', 422)
  return { ...place.deliveryAddress, placeId: place.placeId, unit: v.unit.trim(), recipientName: v.recipientName.trim(), phone: v.phone.trim(), instructions: v.instructions.trim() }
}
export function privateAddress(value: StoredDeliverySelection) {
  return { country_code: value.countryCode, province_code: value.provinceCode, city: value.city, postal_code: value.postalCode, street: value.street, unit: value.unit, recipient_name: value.recipientName, phone: value.phone, instructions: value.instructions }
}

/** Recheck a public meeting location against Google; a client-provided ID alone is not proof. */
export async function verifyMeetingSelection(value: Record<string, unknown>, actor: string): Promise<void> {
  const id = value.meetup_place_id
  if (value.meetup_location_provider !== 'google' || typeof id !== 'string' || !/^[A-Za-z0-9_-]{6,256}$/.test(id) || typeof value.meetup_location !== 'string') throw new ListingApiError('Choose a meetup location from Google Places.')
  guardPlacesRate(actor)
  const place = await searchPlaces('details', id, crypto.randomUUID(), fetch, true, false) as InternalPlaceDetails
  const label = normalizeMeetingLabel(value.meetup_location)
  if (place.placeId !== id || !place.location || !label || ![place.displayName, place.formattedAddress].map(normalizeMeetingLabel).includes(label)) throw new ListingApiError('Choose the meeting location again from Google Places before sending.', 422)
}
