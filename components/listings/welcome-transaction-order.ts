import type { OrderFlowData } from '@/hooks/use-order-flow'
import { offerEconomics } from '@/lib/offer-economics'
import type { ChatListing } from '@/types/conversation'
import type { Offer } from '@/types/offer'
import type { FormalOrder } from '@/types/order'

export type ExamplePhase = 'payment' | 'handoff' | 'protection' | 'completed'

export function welcomeTransactionOrder(offer: Offer, listing: ChatListing, sellerName: string, condition: string, description: string, subcategory: string, phase: ExamplePhase): { order: FormalOrder; data: OrderFlowData } {
  const id = 'welcome-demo-order'
  const terms = offer.terms
  const amount = offerEconomics(terms)
  const agreementAt = offer.createdAt
  const after = (minutes: number) => new Date(Date.parse(agreementAt) + minutes * 60000).toISOString()
  const paid = phase !== 'payment'
  const handedOff = phase === 'protection' || phase === 'completed'
  const complete = phase === 'completed'
  const order: FormalOrder = {
    id, requestId: 'welcome-demo-request', conversationId: offer.conversationId, listingId: listing.id,
    buyerId: offer.buyerId, sellerId: offer.sellerId, listingProvenance: listing.provenance,
    snapshot: { buyer: 'Example buyer', seller: sellerName, buyerId: offer.buyerId, sellerId: offer.sellerId, listing,
      draft: { price: amount.item, fulfillment: 'meet', location: terms.fulfillment === 'on_campus' ? terms.meetupLocation : '', shippingCost: 'included', shippingFee: null, shippingMethod: '', note: '', scheduleMode: 'scheduled', scheduledAt: Date.parse(agreementAt) } },
    protocolVersion: 2, v2: { terms, condition, description, subcategory, materialHash: 'local-example-only', askingPriceCents: listing.price },
    economics: { itemCents: amount.item, deliveryCents: amount.delivery, buyerServiceFeeCents: amount.fee, buyerTotalCents: amount.total, sellerPlatformFeeCents: 0, sellerGrossCents: amount.sellerGross, feeRule: 'illustrative' },
    lifecycle: complete ? 'completed' : 'open', holdsListing: false, moneyStatus: 'finalized', paymentStatus: paid ? 'paid' : 'pending',
    paymentPaidAt: paid ? after(10) : null, payoutStatus: complete ? 'eligible' : 'not_eligible', fulfillmentStatus: handedOff ? 'fulfilled' : paid ? 'awaiting_fulfillment' : 'awaiting_payment',
    itemAmount: amount.item, shippingAmount: amount.delivery, serviceFee: amount.fee, totalAmount: amount.total,
    createdAt: agreementAt, acceptedAt: agreementAt, reservationStartedAt: null, reservationExpiresAt: null,
    history: complete ? [{ id: 'welcome-demo-history', kind: 'order_completed', occurredAt: after(1500), actorRole: 'system', label: 'Example completed', source: 'order' }] : [],
  }
  const data: OrderFlowData = {
    fulfillment: { orderId: id, agreement: { orderId: id, buyerConfirmedAt: agreementAt, sellerConfirmedAt: agreementAt, preservedProgress: false, complete: true, serverTime: agreementAt },
      handoffReady: false, handoffConfirmedAt: handedOff ? after(30) : null, protectionStartedAt: handedOff ? after(30) : null, protectionExpiresAt: null, protectionCompletedAt: complete ? after(1500) : null, protectionHold: false, caseState: null, payoutEligible: complete, serverTime: agreementAt, deliveryStartedAt: null,
      cancellation: { orderId: id, deliveryStartedAt: null, canCancel: false, state: null, path: null, requestedAt: null, requestingRole: null, reason: null, note: null, sellerResponse: null, sellerRespondedAt: null, settlement: null, serverTime: agreementAt } },
    checkout: null, courier: null, credential: null, interac: null, interacReceivingEmail: null, interacReceivingEmailState: 'missing',
  }
  return { order, data }
}
