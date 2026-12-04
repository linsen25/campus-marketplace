import type { OrderFlowData } from '@/hooks/use-order-flow'
import type { FormalOrder } from '@/types/order'

export type CurrentOrderStep =
  | 'cancellation'
  | 'cancelled'
  | 'checkout'
  | 'completed'
  | 'delivery'
  | 'exchange'
  | 'expired'
  | 'handoff'
  | 'inspect'
  | 'loading'
  | 'payment'
  | 'protection'
  | 'review'
  | 'shipment'

export type ParticipantOrderStatus = {
  label: string
  occurredAt: string | null
}

/**
 * A participant-scoped display projection. It only describes server state and
 * is deliberately separate from the page the user is currently viewing.
 */
export function participantOrderStatus(
  order: FormalOrder,
  data: OrderFlowData | null,
  role: 'buyer' | 'seller'
): ParticipantOrderStatus {
  if (order.lifecycle === 'completed')
    return { label: 'Completed', occurredAt: null }
  if (order.lifecycle === 'cancelled')
    return { label: 'Order cancelled', occurredAt: null }
  if (order.lifecycle === 'expired')
    return { label: 'Order expired', occurredAt: null }
  if (!data) return { label: 'Status loading', occurredAt: null }
  const buyer = role === 'buyer'
  const agreement = data.fulfillment.agreement
  const cancellation = data.fulfillment.cancellation
  if (cancellation?.state)
    return {
      label:
        cancellation.state === 'disputed'
          ? 'Cancellation disputed'
          : 'Cancellation pending',
      occurredAt: cancellation.requestedAt,
    }
  if (!agreement?.complete) {
    const ownConfirmation = buyer
      ? agreement?.buyerConfirmedAt
      : agreement?.sellerConfirmedAt
    return {
      label: ownConfirmation ? 'Agreement confirmed' : 'Agreement pending',
      occurredAt: ownConfirmation || null,
    }
  }
  if (order.v2?.terms.paymentMode === 'external') {
    if (order.v2.terms.paymentMethod === 'interac_etransfer') {
      const interac = data.interac
      if (!interac)
        return { label: 'Interac status unavailable', occurredAt: null }
      if (interac.status === 'pending')
        return {
          label: buyer
            ? 'Payment report required'
            : 'Waiting for payment report',
          occurredAt: null,
        }
      if (interac.status === 'payment_reported')
        return {
          label: buyer ? 'Payment reported' : 'Receipt confirmation required',
          occurredAt: interac.buyerReportedAt,
        }
      return {
        label: buyer ? 'Seller receipt confirmed' : 'Receipt confirmed',
        occurredAt: interac.sellerReceivedAt,
      }
    }
    const exchange = data.fulfillment.externalExchange
    const ownConfirmation = buyer
      ? exchange?.buyerConfirmedAt
      : exchange?.sellerConfirmedAt
    if (exchange?.status === 'disputed')
      return { label: 'Exchange disputed', occurredAt: exchange.disputedAt }
    return {
      label: ownConfirmation ? 'Exchange confirmed' : 'Exchange pending',
      occurredAt: ownConfirmation || null,
    }
  }
  if (order.paymentStatus === 'failed')
    return {
      label: buyer ? 'Payment failed' : 'Waiting for payment retry',
      occurredAt: null,
    }
  if (order.paymentStatus === 'processing')
    return { label: 'Payment processing', occurredAt: null }
  if (order.paymentStatus !== 'paid')
    return {
      label: buyer ? 'Payment required' : 'Waiting for payment',
      occurredAt: null,
    }
  if (data.fulfillment.protectionStartedAt)
    return {
      label: data.fulfillment.protectionHold
        ? 'Protection on hold'
        : 'Protection active',
      occurredAt: data.fulfillment.protectionStartedAt,
    }
  if (data.fulfillment.handoffConfirmedAt)
    return {
      label: 'Handoff confirmed',
      occurredAt: data.fulfillment.handoffConfirmedAt,
    }
  if (data.courier?.deliveredAt)
    return {
      label: buyer ? 'Delivery received' : 'Delivery completed',
      occurredAt: data.courier.deliveredAt,
    }
  if (data.courier?.shippedAt)
    return {
      label: buyer ? 'Shipment in transit' : 'Shipment recorded',
      occurredAt: data.courier.shippedAt,
    }
  if (data.fulfillment.deliveryStartedAt)
    return {
      label: buyer ? 'Delivery in progress' : 'Delivery started',
      occurredAt: data.fulfillment.deliveryStartedAt,
    }
  return {
    label: buyer ? 'Waiting for fulfillment' : 'Fulfillment required',
    occurredAt: null,
  }
}

/** Presentation derivation only; Agreement readiness is server-authoritative. */
export function currentOrderStep(
  order: FormalOrder,
  data: OrderFlowData | null
): CurrentOrderStep {
  if (order.lifecycle !== 'open') return order.lifecycle
  if (!data) return 'loading'
  // A cancellation or settlement dispute blocks every payment path. Check it
  // before selecting the external-exchange presentation branch so an
  // in-flight External cancellation cannot render actionable exchange UI.
  if (data.fulfillment.cancellation?.state) return 'cancellation'
  if (order.v2?.terms.paymentMode === 'external')
    return !data.fulfillment.agreement?.complete ? 'review' : 'exchange'
  if (data.fulfillment.protectionStartedAt) return 'protection'
  if (order.paymentStatus === 'paid') {
    if (order.v2?.terms.fulfillment === 'delivery') {
      if (order.v2.terms.deliveryMethod === 'courier') return 'shipment'
      return data.fulfillment.deliveryStartedAt ? 'handoff' : 'delivery'
    }
    return 'handoff'
  }
  if (!data.fulfillment.agreement?.complete) return 'review'
  if (
    order.paymentStatus === 'processing' ||
    order.paymentStatus === 'refunded'
  )
    return 'payment'
  if (
    order.v2?.terms.fulfillment === 'delivery' &&
    data.checkout?.checkoutStartedAt
  )
    return 'checkout'
  return order.v2?.terms.fulfillment === 'delivery' ? 'checkout' : 'payment'
}

/** Compact workspace stepper: paused/unavailable flow never advertises an active step. */
export function workspaceOrderProgress(
  order: FormalOrder,
  data: OrderFlowData | null,
  flowUnavailable: boolean,
  exchangeOrPaymentComplete: boolean
) {
  const agreement = data?.fulfillment.agreement
  return {
    steps: ['Agreement', 'Exchange', 'Completed'],
    current:
      order.lifecycle === 'open' && data && !flowUnavailable && !data.fulfillment.cancellation?.state
        ? agreement?.complete && !exchangeOrPaymentComplete
          ? 1
          : agreement?.complete
          ? null
          : 0
        : null,
    completed:
      order.lifecycle === 'completed'
        ? 3
        : exchangeOrPaymentComplete
        ? 2
        : agreement?.complete
        ? 1
        : 0,
    terminal: order.lifecycle !== 'open',
  }
}

/** Historical OrderProgress mapping. Local review/Next and tab selection are absent. */
// eslint-disable-next-line complexity -- Explicit authoritative reached-stage mapping for the three approved fulfillment flows.
export function currentOrderProgress(
  order: FormalOrder,
  data: OrderFlowData | null
) {
  const terms = order.v2!.terms
  if (terms.paymentMode === 'external') {
    const steps = [
      'Agreement',
      'Meet / Inspect',
      'Confirm exchange',
      'Completed',
    ]
    const exchange = data?.fulfillment.externalExchange
    let reached = data?.fulfillment.agreement?.complete ? 1 : 0
    if (exchange && exchange.status !== 'awaiting_both') reached = 2
    if (order.lifecycle === 'completed') reached = 4
    const terminal =
      order.lifecycle === 'cancelled' || order.lifecycle === 'expired'
    return {
      steps,
      current:
        terminal || reached === 4 || !data || data.fulfillment.cancellation?.state
          ? null
          : reached,
      completed: reached,
      terminal,
    }
  }
  const campus = terms.fulfillment === 'on_campus'
  const courier = !campus && terms.deliveryMethod === 'courier'
  let steps = [
    'Agreement',
    'Payment',
    'Delivery / Inspect',
    'Handoff',
    'Protection',
    'Completed',
  ]
  if (campus)
    steps = [
      'Agreement',
      'Payment',
      'Meet / Inspect',
      'Handoff',
      'Protection',
      'Completed',
    ]
  else if (courier)
    steps = [
      'Agreement',
      'Payment',
      'Shipped',
      'Delivered / Received',
      'Protection',
      'Completed',
    ]
  let reached = data?.fulfillment.agreement?.complete ? 1 : 0
  if (order.paymentPaidAt || order.paymentStatus === 'paid') reached = 2
  if (!campus && !courier && data?.fulfillment.deliveryStartedAt) reached = 3
  if (courier && data?.courier?.shippedAt) reached = 3
  if (courier && data?.courier?.deliveredAt) reached = 4
  if (data?.fulfillment.handoffConfirmedAt) reached = 4
  if (data?.fulfillment.protectionStartedAt) reached = steps.length - 2
  if (order.lifecycle === 'completed') reached = steps.length
  const terminal =
    order.lifecycle === 'cancelled' || order.lifecycle === 'expired'
  return {
    steps,
    current:
      terminal ||
      order.lifecycle === 'completed' ||
      !data ||
      data.fulfillment.cancellation?.state
        ? null
        : reached,
    completed: reached,
    terminal,
  }
}
