import type { ListingFields } from '@/lib/listing-builder'
import { parseMeetingLocation } from '@/lib/meeting-location'
import { parseOfferAmount } from '@/lib/offer-amount'

export type ResaleListingPreferences = Pick<ListingFields, 'preferredFulfillment' | 'meetingArea' | 'meetingLocation' | 'meetingLocationDetail' | 'estimatedDeliveryFee' | 'preferredPaymentMode'>

export const defaultResalePreferences: ResaleListingPreferences = {
  preferredFulfillment: 'ON_CAMPUS', meetingArea: 'ON_CAMPUS', meetingLocation: null,
  meetingLocationDetail: '', estimatedDeliveryFee: '0.00', preferredPaymentMode: 'uu_pay',
}

export function validateResalePreferences(input: unknown): ResaleListingPreferences {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid resale preferences.')
  const value = input as Record<string, unknown>
  const fulfillment = value.preferredFulfillment
  const area = value.meetingArea
  const payment = value.preferredPaymentMode
  if (fulfillment !== 'ON_CAMPUS' && fulfillment !== 'DELIVERY') throw new Error('Choose a fulfillment method.')
  if (area !== 'ON_CAMPUS' && area !== 'OTHER') throw new Error('Choose a meeting area.')
  if (payment !== 'uu_pay' && payment !== 'interac_etransfer' && payment !== 'in_person') throw new Error('Choose a payment method.')
  if (fulfillment === 'DELIVERY' && payment === 'in_person') throw new Error('Delivery requires UU Pay.')
  const place = fulfillment === 'ON_CAMPUS' ? parseMeetingLocation(value.meetingLocation) : null
  if (place && (place.provider !== 'google' || !place.placeId)) throw new Error('Choose a Google Place from the suggestions, or clear the default location.')
  const detail = value.meetingLocationDetail
  if (typeof detail !== 'string' || detail.trim().length > 100) throw new Error('Location detail must be at most 100 characters.')
  const fee = typeof value.estimatedDeliveryFee === 'string' ? parseOfferAmount(value.estimatedDeliveryFee.trim() || '0', true) : null
  if (fee === null) throw new Error('Enter a valid non-negative delivery fee.')
  return { preferredFulfillment: fulfillment, meetingArea: area, meetingLocation: place,
    meetingLocationDetail: fulfillment === 'ON_CAMPUS' ? detail.trim() : '',
    estimatedDeliveryFee: fulfillment === 'DELIVERY' ? `${Math.floor(fee / 100)}.${String(fee % 100).padStart(2, '0')}` : '0.00', preferredPaymentMode: fulfillment === 'DELIVERY' ? 'uu_pay' : payment }
}
