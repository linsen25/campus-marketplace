import type { PreviewRequest } from '@/lib/order-interaction-preview'
import type { OfferTerms } from '@/types/offer'

/** Participant-readable projection of a persisted Order, never a local preview store. */
export type MeetupRevision = {
  id: string
  revision: number
  baseConfirmedId: string | null
  location: string
  scheduledAt: string
  note: string
  status:
    | 'closed'
    | 'confirmed'
    | 'declined'
    | 'pending'
    | 'superseded'
    | 'withdrawn'
  proposerRole: 'buyer' | 'seller' | 'system'
  deciderRole: 'buyer' | 'seller' | 'system'
  proposedAt: string
  decidedAt: string | null
}
export type OrderMeetup = { mutable: boolean; revisions: MeetupRevision[] }
export type OrderListingProvenance =
  | { channel: 'resale' }
  | { channel: 'shop'; shopName: string }

/**
 * A participant-readable fact already present in the persisted Order projection.
 * It is not a client-side progress estimate and it deliberately omits events
 * whose authoritative timestamp is unavailable.
 */
export type OrderHistoryEvent = {
  id: string
  kind:
    | 'agreement_buyer_confirmed'
    | 'agreement_seller_confirmed'
    | 'courier_delivered'
    | 'courier_shipped'
    | 'external_exchange_buyer_confirmed'
    | 'external_exchange_completed'
    | 'external_exchange_seller_confirmed'
    | 'handoff_confirmed'
    | 'interac_buyer_reported'
    | 'interac_seller_confirmed'
    | 'order_accepted'
    | 'order_cancelled'
    | 'order_completed'
    | 'order_created'
    | 'payment_paid'
    | 'protection_completed'
    | 'reservation_expired'
  occurredAt: string
  actorRole: 'buyer' | 'seller' | 'system' | null
  label: string
  detail?: string
  source: 'exchange' | 'fulfillment' | 'order' | 'payment' | 'request'
}

/**
 * Bounded receipt data derived only from the participant Order DTO. It is not
 * a provider receipt, invoice, fulfillment assertion, or quantity record.
 */
export type OrderReceipt = {
  orderId: string
  createdAt: string
  acceptedAt: string | null
  listing: {
    id: string
    title: string
    category?: string
    condition?: string
    photoUrls: string[]
  }
  participants: { buyer: string; seller: string }
  agreement: {
    itemCents: number
    deliveryCents: number | null
    serviceFeeCents: number | null
    buyerTotalCents: number | null
    currency: 'CAD'
    terms?: OfferTerms
  }
  payment: {
    agreedMode?: 'external' | 'uu_pay'
    agreedMethod?: 'in_person' | 'interac_etransfer' | 'uu_pay'
    status: FormalOrder['paymentStatus']
    paidAt: string | null
  }
  fulfillment: {
    plannedTerms?: OfferTerms
    confirmedMeetup?: {
      location: string
      scheduledAt: string
      note: string
      confirmedAt: string | null
    }
  }
  cancellation: FormalOrder['cancellation']
}

export type FormalOrder = {
  listingProvenance?: OrderListingProvenance
  economics?: {
    itemCents: number
    deliveryCents: number
    buyerServiceFeeCents: number
    buyerTotalCents: number
    sellerPlatformFeeCents: 0
    sellerGrossCents: number
    feeRule: string
  }
  campusPayment?: {
    inspectionConfirmedAt: string | null
    itemCents: number
    feeCents: number
    totalCents: number
    feeRule: string
  }
  meetup?: OrderMeetup

  protocolVersion?: 1 | 2
  v2?: {
    terms: OfferTerms
    condition: string
    description: string
    subcategory: string
    materialHash: string
    askingPriceCents: number
  }
  id: string
  requestId: string
  conversationId: string
  listingId: string
  buyerId: string | null
  sellerId: string | null
  snapshot: PreviewRequest['snapshot']
  lifecycle: 'cancelled' | 'completed' | 'expired' | 'open'
  cancellation?: {
    at: string
    byRole: 'buyer' | 'seller'
    reasonCode: string
    reason: string
    note: string
  } | null
  holdsListing: boolean
  moneyStatus: 'finalized' | 'shipping_pending' | 'v2_pending'
  paymentStatus: 'failed' | 'paid' | 'pending' | 'processing' | 'refunded'
  paymentPaidAt: string | null
  payoutStatus:
    | 'eligible'
    | 'failed'
    | 'not_eligible'
    | 'on_hold'
    | 'paid'
    | 'pending'
    | 'processing'
  fulfillmentStatus: 'awaiting_fulfillment' | 'awaiting_payment' | 'fulfilled'
  itemAmount: number
  shippingAmount: number | null
  serviceFee: number | null
  totalAmount: number | null
  createdAt: string
  acceptedAt?: string | null
  expiredAt?: string | null
  reservationStartedAt: string | null
  reservationExpiresAt: string | null
  /** Optional additive projections for History and Receipt UI consumers. */
  history?: readonly OrderHistoryEvent[]
  receipt?: OrderReceipt
}
export type FormalOrders = { orders: FormalOrder[]; serverTime: string }
