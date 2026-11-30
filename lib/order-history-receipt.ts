import type {
  FormalOrder,
  MeetupRevision,
  OrderHistoryEvent,
  OrderReceipt,
} from '@/types/order'

type HistoryCandidate = Omit<OrderHistoryEvent, 'occurredAt'> & {
  occurredAt: string | null | undefined
}

/**
 * Participant-scoped event facts returned by the History-only database RPC.
 * The API deliberately carries no payment references, addresses, or other
 * private operation metadata.
 */
export type TrustedOrderHistoryFact = {
  id: string
  eventType: string
  occurredAt: string | null | undefined
  actorRole: 'buyer' | 'seller' | 'system' | null
}

function trustedTimestamp(value: string | null | undefined) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
    ? value
    : null
}

/**
 * Maps only timestamps already stored in the participant Order projection.
 * A missing completion/refund timestamp intentionally creates no event.
 */
export function buildOrderHistory(
  order: Pick<
    FormalOrder,
    | 'acceptedAt'
    | 'cancellation'
    | 'createdAt'
    | 'expiredAt'
    | 'id'
    | 'lifecycle'
    | 'paymentPaidAt'
  >
): readonly OrderHistoryEvent[] {
  const candidates: HistoryCandidate[] = [
    {
      id: `${order.id}:order-created`,
      kind: 'order_created',
      occurredAt: order.createdAt,
      actorRole: null,
      label: 'Order created',
      source: 'order',
    },
    {
      id: `${order.id}:order-accepted`,
      kind: 'order_accepted',
      occurredAt: order.acceptedAt,
      actorRole: null,
      label: 'Offer accepted',
      source: 'request',
    },
    {
      id: `${order.id}:payment-paid`,
      kind: 'payment_paid',
      occurredAt: order.paymentPaidAt,
      actorRole: null,
      label: 'Payment paid',
      source: 'payment',
    },
  ]
  if (order.lifecycle === 'expired')
    candidates.push({
      id: `${order.id}:reservation-expired`,
      kind: 'reservation_expired',
      occurredAt: order.expiredAt,
      actorRole: 'system',
      label: 'Reservation expired',
      source: 'order',
    })
  if (order.cancellation)
    candidates.push({
      id: `${order.id}:order-cancelled`,
      kind: 'order_cancelled',
      occurredAt: order.cancellation.at,
      actorRole: order.cancellation.byRole,
      label: 'Order cancelled',
      ...(order.cancellation.reason
        ? { detail: order.cancellation.reason }
        : {}),
      source: 'order',
    })

  return normaliseOrderHistory(candidates)
}

// For events with identical recorded times, use a stable workflow tie-breaker.
// This does not imply distinct timestamps or infer missing events.
const historyTieOrder: Partial<Record<OrderHistoryEvent['kind'], number>> = {
  order_created: 0,
  order_accepted: 1,
  agreement_buyer_confirmed: 2,
  agreement_seller_confirmed: 2,
  handoff_confirmed: 4,
  external_exchange_completed: 5,
  protection_completed: 5,
  order_completed: 6,
}

/** Stable, bounded ordering for facts from a single participant Order. */
export function normaliseOrderHistory(
  candidates: readonly HistoryCandidate[]
): readonly OrderHistoryEvent[] {
  const seen = new Set<string>()
  return candidates
    .flatMap((candidate) => {
      const occurredAt = trustedTimestamp(candidate.occurredAt)
      if (!occurredAt || seen.has(candidate.id)) return []
      seen.add(candidate.id)
      return [{ ...candidate, occurredAt }]
    })
    .sort(
      (a, b) =>
        Date.parse(a.occurredAt) - Date.parse(b.occurredAt) ||
        (historyTieOrder[a.kind] ?? 3) - (historyTieOrder[b.kind] ?? 3) ||
        a.id.localeCompare(b.id)
    )
}

const trustedEventPresentation: Record<
  string,
  Pick<OrderHistoryEvent, 'kind' | 'label' | 'source'>
> = {
  agreement_buyer_confirmed: {
    kind: 'agreement_buyer_confirmed',
    label: 'Buyer confirmed Agreement',
    source: 'order',
  },
  agreement_seller_confirmed: {
    kind: 'agreement_seller_confirmed',
    label: 'Seller confirmed Agreement',
    source: 'order',
  },
  courier_delivered: {
    kind: 'courier_delivered',
    label: 'Courier delivery recorded',
    source: 'fulfillment',
  },
  courier_shipped: {
    kind: 'courier_shipped',
    label: 'Courier shipment recorded',
    source: 'fulfillment',
  },
  external_exchange_buyer_confirmed: {
    kind: 'external_exchange_buyer_confirmed',
    label: 'Buyer confirmed the external exchange',
    source: 'exchange',
  },
  external_exchange_completed: {
    kind: 'external_exchange_completed',
    label: 'External exchange completed',
    source: 'exchange',
  },
  external_exchange_seller_confirmed: {
    kind: 'external_exchange_seller_confirmed',
    label: 'Seller confirmed the external exchange',
    source: 'exchange',
  },
  handoff_confirmed: {
    kind: 'handoff_confirmed',
    label: 'Handoff confirmed',
    source: 'fulfillment',
  },
  interac_buyer_reported: {
    kind: 'interac_buyer_reported',
    label: 'Buyer reported an Interac e-Transfer',
    source: 'payment',
  },
  interac_seller_confirmed: {
    kind: 'interac_seller_confirmed',
    label: 'Seller confirmed the Interac e-Transfer',
    source: 'payment',
  },
  order_completed: {
    kind: 'order_completed',
    label: 'Order completed',
    source: 'order',
  },
  payment_paid: {
    kind: 'payment_paid',
    label: 'Payment paid',
    source: 'payment',
  },
  protection_completed: {
    kind: 'protection_completed',
    label: 'Protection completed',
    source: 'fulfillment',
  },
}

/** Maps only allowlisted event types from the participant History RPC. */
export function trustedOrderHistoryCandidates(
  facts: readonly TrustedOrderHistoryFact[]
): HistoryCandidate[] {
  return facts.flatMap((fact) => {
    const presentation = trustedEventPresentation[fact.eventType]
    if (!presentation) return []
    return [
      {
        id: fact.id,
        occurredAt: fact.occurredAt,
        actorRole: fact.actorRole,
        ...presentation,
      },
    ]
  })
}

/**
 * Extends the base Order projection with server-verified, participant-scoped
 * events. Unknown, duplicate, and undated data is discarded fail-closed.
 */
export function withTrustedOrderHistory(
  order: FormalOrder,
  facts: readonly TrustedOrderHistoryFact[]
): FormalOrder {
  const base = buildOrderHistory(order)
  const trusted = trustedOrderHistoryCandidates(facts).filter(
    (candidate) =>
      // Newer Orders expose payment_paid_at directly. Prefer that canonical
      // projection over the matching immutable event to avoid a second row.
      candidate.kind !== 'payment_paid' ||
      !base.some((event) => event.kind === 'payment_paid')
  )
  return {
    ...order,
    history: normaliseOrderHistory([...base, ...trusted]),
  }
}

function latestConfirmedMeetup(
  revisions: readonly MeetupRevision[] | undefined
) {
  const confirmed = revisions
    ?.filter(
      (revision) =>
        revision.status === 'confirmed' &&
        trustedTimestamp(revision.scheduledAt) !== null
    )
    .slice()
    .sort(
      (a, b) =>
        Date.parse(a.decidedAt || a.proposedAt) -
          Date.parse(b.decidedAt || b.proposedAt) || a.id.localeCompare(b.id)
    )
    .at(-1)
  if (!confirmed) return undefined
  const scheduledAt = trustedTimestamp(confirmed.scheduledAt)
  if (!scheduledAt) return undefined
  return {
    location: confirmed.location,
    scheduledAt,
    note: confirmed.note,
    confirmedAt: trustedTimestamp(confirmed.decidedAt),
  }
}

/** Builds a display-safe receipt snapshot without inventing provider facts. */
export function buildOrderReceipt(order: FormalOrder): OrderReceipt {
  const terms = order.v2?.terms
  const listing = order.snapshot.listing
  const confirmedMeetup = latestConfirmedMeetup(order.meetup?.revisions)
  return {
    orderId: order.id,
    createdAt: order.createdAt,
    acceptedAt: trustedTimestamp(order.acceptedAt),
    listing: {
      id: order.listingId,
      title: listing.title,
      ...(listing.category ? { category: listing.category } : {}),
      ...(order.v2?.condition ? { condition: order.v2.condition } : {}),
      photoUrls: [...listing.photoUrls],
    },
    participants: {
      buyer: order.snapshot.buyer,
      seller: order.snapshot.seller,
    },
    agreement: {
      itemCents: order.economics?.itemCents ?? order.itemAmount,
      deliveryCents: order.economics?.deliveryCents ?? order.shippingAmount,
      serviceFeeCents:
        order.economics?.buyerServiceFeeCents ?? order.serviceFee,
      buyerTotalCents: order.economics?.buyerTotalCents ?? order.totalAmount,
      currency: 'CAD',
      ...(terms ? { terms } : {}),
    },
    payment: {
      ...(terms?.paymentMode ? { agreedMode: terms.paymentMode } : {}),
      ...(terms?.paymentMethod ? { agreedMethod: terms.paymentMethod } : {}),
      status: order.paymentStatus,
      paidAt: trustedTimestamp(order.paymentPaidAt),
    },
    fulfillment: {
      ...(terms ? { plannedTerms: terms } : {}),
      ...(confirmedMeetup ? { confirmedMeetup } : {}),
    },
    cancellation: order.cancellation,
  }
}

/** Additive read-model fields only; never changes the source Order. */
export function withOrderHistoryAndReceipt(order: FormalOrder): FormalOrder {
  return {
    ...order,
    history: buildOrderHistory(order),
    receipt: buildOrderReceipt(order),
  }
}
