import { useCallback, useEffect, useRef, useState } from 'react'

import { readOrderFlow } from '@/lib/order-flow-api'
import type {
  CourierState,
  DeliveryCheckoutState,
  HandoffCredential,
  InteracPaymentState,
  OrderFulfillmentState,
} from '@/lib/order-flow-api'
import type { FormalOrder } from '@/types/order'

export type OrderFlowData = {
  fulfillment: OrderFulfillmentState
  checkout: DeliveryCheckoutState | null
  courier: CourierState | null
  credential: HandoffCredential | null
  interac: InteracPaymentState | null
  interacReceivingEmail: string | null
  interacReceivingEmailState: 'available' | 'missing' | 'unavailable'
}

/** All progression comes from existing server reads; no local transaction transitions. */
export function useOrderFlow(order: FormalOrder, role: 'buyer' | 'seller') {
  const terms = order.v2!.terms
  const delivery = terms.fulfillment === 'delivery'
  const courier = delivery && terms.deliveryMethod === 'courier'
  const interac =
    terms.paymentMode === 'external' &&
    terms.paymentMethod === 'interac_etransfer'
  const externalMeetup =
    terms.paymentMode === 'external' && terms.fulfillment === 'on_campus'
  const scope = `${order.id}:${role}:${order.lifecycle}:${order.paymentStatus}`
  const generation = useRef(0)
  const [result, setResult] = useState<{
    scope: string
    data: OrderFlowData
  } | null>(null)
  const [failure, setFailure] = useState<{
    scope: string
    message: string
  } | null>(null)
  const refresh = useCallback(async () => {
    const request = ++generation.current
    try {
      const [fulfillment, checkout, shipment, interacPayment] =
        await Promise.all([
          readOrderFlow<OrderFulfillmentState>(order.id, 'fulfillment'),
          delivery
            ? readOrderFlow<DeliveryCheckoutState>(order.id, 'checkout')
            : null,
          courier ? readOrderFlow<CourierState>(order.id, 'courier') : null,
          interac
            ? readOrderFlow<InteracPaymentState>(order.id, 'interac')
            : null,
        ])
      if (
        fulfillment.orderId !== order.id ||
        (checkout && checkout.orderId !== order.id)
      )
        throw new Error('Order context changed. Refresh this Order.')
      // Buyer-held secrets remain server-authorized. External meetup credentials
      // become eligible after the frozen Agreement, while UU Pay still requires Paid.
      const credential =
        role === 'buyer' &&
        !courier &&
        order.lifecycle === 'open' &&
        (order.paymentStatus === 'paid' || externalMeetup) &&
        (!externalMeetup || !interac || interacPayment?.status === 'receipt_confirmed') &&
        (fulfillment.handoffReady || (externalMeetup && fulfillment.agreement?.complete))
          ? await readOrderFlow<HandoffCredential>(order.id, 'credential')
          : null
      let interacReceivingEmail: string | null = null
      let interacReceivingEmailState: OrderFlowData['interacReceivingEmailState'] =
        'missing'
      if (interac && role === 'buyer') {
        try {
          interacReceivingEmail = await readOrderFlow<string | null>(
            order.id,
            'interac-email'
          )
          interacReceivingEmailState = interacReceivingEmail
            ? 'available'
            : 'missing'
        } catch {
          // A contact-data read must never hide the authoritative Order flow.
          interacReceivingEmailState = 'unavailable'
        }
      }
      if (request === generation.current) {
        setResult({
          scope,
          data: {
            fulfillment,
            checkout,
            courier: shipment,
            credential,
            interac: interacPayment,
            interacReceivingEmail,
            interacReceivingEmailState,
          },
        })
        setFailure(null)
      }
    } catch {
      if (request === generation.current) {
        setResult(null)
        setFailure({
          scope,
          message:
            'Unable to load the current transaction step. Refresh to retry.',
        })
      }
      throw new Error('Unable to refresh transaction state.')
    }
  }, [
    scope,
    order.id,
    order.lifecycle,
    order.paymentStatus,
    role,
    delivery,
    courier,
    interac,
    externalMeetup,
  ])
  // Mutation callbacks may span a parent Order update; refresh the latest scope.
  const latestRefresh = useRef(refresh)
  latestRefresh.current = refresh
  const refreshLatest = useCallback(() => latestRefresh.current(), [])
  useEffect(() => {
    refresh().catch(() => {})
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps -- This is an async request generation, not a DOM ref; invalidate the latest request on cleanup.
      generation.current++
    }
  }, [refresh, order])
  return {
    data: result?.scope === scope ? result.data : null,
    error: failure?.scope === scope ? failure.message : '',
    refresh: refreshLatest,
  }
}
