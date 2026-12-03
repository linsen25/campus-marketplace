import { normalizeMeetingLabel } from '@/lib/meeting-location'
import type { OfferTerms } from '@/types/offer'
import type { Listing } from '@/types/listing'

/** Only a first Offer uses Listing defaults. Counter/Revise use the compared Offer. */
export function offerListingBaseline(listing: Listing | undefined, askingPrice: number): Partial<OfferTerms> {
  const itemAmountCents = listing?.price ?? askingPrice
  if (listing?.preferredFulfillment === 'DELIVERY') return {
    fulfillment: 'delivery', itemAmountCents, paymentMode: 'uu_pay', paymentMethod: 'uu_pay',
    deliveryMethod: listing.preferredDeliveryMethod ?? undefined,
    deliveryFeeCents: listing.estimatedDeliveryFeeCents ?? 0,
    ...(listing.preferredDeliveryArea ? {deliveryArea:listing.preferredDeliveryArea} : {}),
  }
  const payment = listing?.preferredPaymentMode ?? 'uu_pay'
  return {
    fulfillment: 'on_campus', itemAmountCents,
    paymentMode: payment === 'uu_pay' ? 'uu_pay' : 'external',
    paymentMethod: payment === 'external' ? undefined : payment,
    meetupLocation: listing?.meetingLocation?.label,
    meetingLocationDetail: listing?.meetingLocationDetail ?? undefined,
  }
}

/** Review estimate. Persisted card summaries come from the server's captured baseline. */
export function offerChangedFields(
  terms: OfferTerms,
  baseline: Partial<OfferTerms>
) {
  const current = terms as unknown as Record<string, unknown>
  const prior = baseline as unknown as Record<string, unknown>
  return [
    ['Price', 'itemAmountCents'],
    ['Fulfillment', 'fulfillment'],
    ['Payment method', 'paymentMethod'],
    ['Meeting location', 'meetupLocation'],
    ['Location details', 'meetingLocationDetail'],
    ['Meetup time', 'scheduledAt'],
    ['Delivery method', 'deliveryMethod'],
    ['Delivery fee', 'deliveryFeeCents'],
    ['Delivery area', 'deliveryArea'],
    ['Dispatch date', 'dispatchDate'],
    ['Estimated arrival date', 'estimatedArrivalDate'],
    ['Note', 'note'],
  ]
    .filter(([, key]) => {
      if (key === 'paymentMethod') {
        const payment = (value: Record<string, unknown>) =>
          (value.paymentMode ?? 'uu_pay') === 'uu_pay'
            ? 'uu_pay'
            : value.paymentMethod ?? 'external_unspecified'
        return payment(current) !== payment(prior)
      }
      if (key === 'meetupLocation')
        return (
          normalizeMeetingLabel(current[key]) !==
          normalizeMeetingLabel(prior[key])
        )
      return (
        JSON.stringify(current[key] ?? '') !== JSON.stringify(prior[key] ?? '')
      )
    })
    .map(([label]) => label)
}
