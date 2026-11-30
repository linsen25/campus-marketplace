import type { FormalOrder } from '@/types/order'

type HistoryOutcome = {
  label: 'Cancelled' | 'Completed' | 'Expired' | 'Refunded'
  timestamp: string | null
  detail: string
}

export function orderHistoryPaymentPresentation(
  order: Pick<FormalOrder, 'receipt'>
) {
  const method = order.receipt?.payment.agreedMethod
  if (method === 'uu_pay')
    return {
      title: 'Pay by UU',
      detail: 'UU payment status is shown from the Order record.',
    }
  if (method === 'interac_etransfer')
    return {
      title: 'Interac e-Transfer',
      detail: 'No UU payment protection.',
    }
  if (method === 'in_person')
    return { title: 'Cash on meetup', detail: 'No UU payment protection.' }
  return {
    title: 'External payment',
    detail: 'Method unspecified. No UU payment protection.',
  }
}

/**
 * A terminal label is useful even when the schema lacks a dedicated outcome
 * timestamp. The timestamp stays null instead of being inferred from updates.
 */
export function orderHistoryOutcome(
  order: Pick<
    FormalOrder,
    'cancellation' | 'expiredAt' | 'lifecycle' | 'paymentStatus'
  >
): HistoryOutcome {
  if (order.lifecycle === 'cancelled')
    return {
      label: 'Cancelled',
      timestamp: order.cancellation?.at || null,
      detail: order.cancellation?.reason || 'Cancellation reason not recorded.',
    }
  if (order.lifecycle === 'expired')
    return {
      label: 'Expired',
      timestamp: order.expiredAt || null,
      detail: 'The reservation expired before the Order could continue.',
    }
  if (order.paymentStatus === 'refunded')
    return {
      label: 'Refunded',
      timestamp: null,
      detail: 'No refund event is shown without a trusted refund timestamp.',
    }
  return {
    label: 'Completed',
    timestamp: null,
    detail: 'Completion is shown from the persisted Order lifecycle.',
  }
}
