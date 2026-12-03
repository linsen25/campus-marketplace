import { marketplaceRequest } from '@/lib/listings-api'
import type { Agreement, Offer, OfferEvent, OfferTerms } from '@/types/offer'
import type { DeliverySelection, StoredDeliverySelection } from '@/lib/delivery-destination'

export type OfferHistory = {
  offers: Offer[]
  events: OfferEvent[]
  agreements?: Agreement[]
}
export const getOffers = (id: string) =>
  marketplaceRequest<OfferHistory>(
    `/api/offers?conversationId=${encodeURIComponent(id)}`,
    'GET'
  )
export function offerPayload(terms: OfferTerms) {
  const common = {
    item_amount_cents: terms.itemAmountCents,
    note: terms.note,
    payment_mode:
      terms.fulfillment === 'delivery'
        ? 'uu_pay'
        : terms.paymentMode ?? 'uu_pay',
    payment_mode_version: 1,
    ...(terms.paymentMethod ? { payment_method: terms.paymentMethod } : {}),
  }
  return terms.fulfillment === 'on_campus'
    ? {
        ...common,
        fulfillment: 'on_campus',
        meetup_location: terms.meetupLocation,
        ...(terms.meetingLocationDetail && {
          meeting_location_detail: terms.meetingLocationDetail,
        }),
        ...(terms.meetupLocationProvider && terms.meetupPlaceId
          ? {
              meetup_location_provider: terms.meetupLocationProvider,
              meetup_place_id: terms.meetupPlaceId,
            }
          : {}),
        scheduled_at: terms.scheduledAt,
      }
    : {
        ...common,
        fulfillment: 'delivery',
        delivery_fee_cents: terms.deliveryFeeCents,
        delivery_method: terms.deliveryMethod,
        ...(terms.dispatchDate && { dispatch_date: terms.dispatchDate }),
        ...(terms.estimatedArrivalDate && { estimated_arrival_date: terms.estimatedArrivalDate }),
        ...(terms.deliveryArea && {
          delivery_area: {
            country_code: terms.deliveryArea.countryCode,
            province_code: terms.deliveryArea.provinceCode,
            city_label: terms.deliveryArea.cityLabel,
            postal_prefix: terms.deliveryArea.postalPrefix,
          },
        }),
      }
}
export const sendOffer = (
  conversationId: string,
  terms: OfferTerms,
  clientActionId: string,
  comparison?: { id: string; kind: 'counter' | 'revise' },
  deliverySelection?: DeliverySelection
) =>
  marketplaceRequest<Offer>('/api/offers', 'POST', {
    conversationId,
    terms: offerPayload(terms),
    ...(deliverySelection && { deliverySelection }),
    clientActionId,
    ...(comparison && {
      comparisonOfferId: comparison.id,
      kind: comparison.kind,
    }),
  })
export const withdrawOffer = (id: string, clientActionId: string) =>
  marketplaceRequest<Offer>(
    `/api/offers/${encodeURIComponent(id)}/withdraw`,
    'POST',
    { clientActionId }
  )

export const acceptOffer = (id: string, clientActionId: string) =>
  marketplaceRequest<{ orderId: string; buyerId: string; sellerId: string }>(
    `/api/offers/${encodeURIComponent(id)}/accept`,
    'POST',
    { clientActionId }
  )
export const denyOffer = (id: string, clientActionId: string) =>
  marketplaceRequest<Offer>(
    `/api/offers/${encodeURIComponent(id)}/deny`,
    'POST',
    { clientActionId }
  )

export const confirmOfferAgreement = (id: string, clientActionId: string) =>
  marketplaceRequest<{ orderId: string | null }>(
    `/api/offers/${encodeURIComponent(id)}/confirm`, 'POST', { clientActionId }
  )

export const getOwnOfferDeliveryAddress = (id: string) =>
  marketplaceRequest<StoredDeliverySelection | null>(`/api/offers/${encodeURIComponent(id)}/address`, 'GET')
export const saveOfferDeliveryAddress = (id: string, deliverySelection: DeliverySelection) =>
  marketplaceRequest<{ saved: boolean }>(`/api/offers/${encodeURIComponent(id)}/address`, 'POST', { deliverySelection })
