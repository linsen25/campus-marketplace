import { useRouter } from 'next/router'
import { useCallback, useRef, useState } from 'react'

import ShiningButton from '@/components/animata/button/shining-button'
import { DialogCloseButton } from '@/components/ui/dialog-close-button'
import { PaymentUnavailableDialog } from '@/components/home/payment-unavailable-dialog'
import { StripeOrderPayment } from '@/components/payments/stripe-order-payment'
import { FadingDialog } from '@/components/ui/fading-dialog'
import { useFinancialCapabilities } from '@/hooks/use-financial-capabilities'
import { offerAmount } from '@/lib/offer-amount'
import { mutateCampusOrder } from '@/lib/orders-api'
import { findConversation } from '@/lib/messages-api'
import type { FormalOrder } from '@/types/order'

import detail from './order-detail-preview.module.css'
import profile from './profile.module.css'
import paymentStyles from './order-payment-ui.module.css'

const paymentTitles = {
  pending: 'Payment pending',
  processing: 'Payment processing',
  paid: 'Payment confirmed',
  failed: 'Payment failed',
  refunded: 'Payment refunded',
}

// Local state blocks repeated interaction while reconciling; it never supplies a status.
export function OrderCampusPayment({
  order,
  role,
  onRefresh,
  onUpdated,
  showDetails = true,
  disabled = false,
}: {
  order: FormalOrder
  role: 'buyer' | 'seller'
  onRefresh: () => Promise<void>
  onUpdated: (order: FormalOrder, serverTime: string) => void
  showDetails?: boolean
  disabled?: boolean
}) {
  const router = useRouter()
  const capability = useFinancialCapabilities()
  const refreshCapabilities = capability.refresh
  const busy = useRef(false)
  const needsReconciliation = useRef(false)
  const command = useRef<{ action: string; key: string }>()
  const [blocked, setBlocked] = useState(false)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')
  const [paymentPanel, setPaymentPanel] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [sellerPaymentBlocked, setSellerPaymentBlocked] = useState(false)
  const [contactingSeller, setContactingSeller] = useState(false)
  const payment = order.campusPayment
  const buyer = role === 'buyer'
  const channel = order.listingProvenance?.channel === 'shop' ? 'shop' : 'resale'
  const variant = channel === 'shop' ? 'green' : 'purple'
  const active = order.lifecycle === 'open'
  const eligible =
    !disabled &&
    active &&
    ['pending', 'failed', 'processing'].includes(order.paymentStatus)
  const method = capability.data?.paymentMethod.status
  const refresh = useCallback(async () => {
    try {
      await onRefresh()
      await refreshCapabilities()
      needsReconciliation.current = false
      setBlocked(false)
      setError('')
    } catch {
      setError('Unable to refresh. Retry refreshing the Order to recover.')
    }
  }, [refreshCapabilities, onRefresh])
  const preparePayment = useCallback(async () => {
    if (busy.current || disabled || !buyer || !eligible)
      throw new Error('Payment is not available for this Order.')
    busy.current = true
    setRunning(true)
    setBlocked(true)
    setError('')
    command.current = command.current || {
      action: 'payment',
      key: crypto.randomUUID(),
    }
    try {
      const result = await mutateCampusOrder(
        order.id,
        'payment',
        command.current.key
      )
      onUpdated(result.order, result.serverTime)
      if (
        !result.paymentConfirmation ||
        result.paymentConfirmation.nextAction !== 'confirm'
      )
        throw new Error(
          'Payment is already being confirmed. Refresh the Order before retrying.'
        )
      return {
        clientSecret: result.paymentConfirmation.clientSecret,
        paymentIntentId: result.paymentConfirmation.paymentIntentId,
      }
    } catch (e) {
      needsReconciliation.current = true
      await refresh()
      const errorCode =
        e && typeof e === 'object' ? (e as { code?: unknown }).code : undefined
      if (errorCode === 'seller_payout_not_ready') {
        setPaymentPanel(false)
        setSellerPaymentBlocked(true)
        setBlocked(false)
        setError('')
        throw e
      }
      const message =
        e instanceof Error ? e.message : 'Unable to prepare payment.'
      setError(message)
      throw e
    } finally {
      busy.current = false
      setRunning(false)
    }
  }, [buyer, disabled, eligible, onUpdated, order.id, refresh])
  let title = paymentTitles[order.paymentStatus]
  if (!buyer && order.paymentStatus === 'failed')
    title = 'Payment not completed'
  if (!active) title = 'Payment not completed'
  const pay = () => {
    setPaymentPanel(true)
  }
  const closePayment = () => {
    if (running || confirming) return
    setPaymentPanel(false)
    setBlocked(false)
  }
  const manage = () => {
    router.push('/home?section=settings&focus=payments-payouts').catch(() => {})
  }
  const contactSeller = async () => {
    if (contactingSeller) return
    setContactingSeller(true)
    try {
      const conversation = await findConversation(
        order.listingId,
        order.listingProvenance?.channel === 'shop'
      )
      await router.push(
        `/home?section=messages&destination=${conversation.role}&conversation=${conversation.id}`
      )
    } catch {
      setError('Unable to contact the seller. Please try again.')
    } finally {
      setContactingSeller(false)
    }
  }
  return (
    <>
      <section
        className={showDetails ? profile.panel : undefined}
        aria-label="Payment"
        data-campus-payment={order.paymentStatus}
        data-payment-channel={channel}
      >
        <h4>{title}</h4>
        {!active && <p>This Order is closed. No payment was completed.</p>}
        {showDetails && active && !buyer && (
          <p>
            Waiting for Buyer payment. Fulfillment follows authoritative Payment
            confirmed; do not rely on screenshots, emails or chat claims.
          </p>
        )}
        {showDetails && active && buyer && (
          <p>
            Secure payment before meeting and inspecting the item. Payment does
            not confirm possession or release Seller payout.
          </p>
        )}
        {showDetails && payment && (
          <dl className={detail.amounts}>
            <dt>Item price</dt>
            <dd>{offerAmount(payment.itemCents)}</dd>
            {buyer && (
              <>
                <dt>Service fee</dt>
                <dd>{offerAmount(payment.feeCents)}</dd>
                <dt>Total</dt>
                <dd>{offerAmount(payment.totalCents)}</dd>
              </>
            )}
            {!buyer && (
              <>
                <dt>Seller platform fee</dt>
                <dd>{offerAmount(0)}</dd>
                <dt>Item earnings</dt>
                <dd>{offerAmount(payment.itemCents)}</dd>
                <dt>Payout</dt>
                <dd>Not eligible yet</dd>
              </>
            )}
          </dl>
        )}
        {order.paymentStatus === 'paid' && (
          <p>
            Payment is confirmed. Keep the item with the Seller until the
            Marketplace handoff step is completed.
          </p>
        )}
        {order.paymentStatus === 'processing' && (
          <p>
            Waiting for authoritative payment confirmation. Any accepted
            cancellation will be processed automatically when payment resolves.
          </p>
        )}
        {buyer && eligible && order.paymentStatus !== 'processing' &&
          (method !== 'set' || capability.error) && (
            <p>
              {method === 'needs_attention'
                ? 'Your payment method needs attention.'
                : 'Set up a payment method before paying.'}
            </p>
          )}
        {error && <p role="alert">{error}</p>}
        {((buyer && active && order.paymentStatus === 'processing') ||
          (buyer && eligible) || error || blocked) && (
          <div className={paymentStyles.actions}>
            {buyer && active && order.paymentStatus === 'processing' && (
              <ShiningButton
                variant="outline"
                widthMode="intrinsic"
                showArrow={false}
                disabled={blocked || disabled || running}
                onClick={pay}
              >
                Resume payment
              </ShiningButton>
            )}
            {buyer && eligible && order.paymentStatus !== 'processing' &&
              (method !== 'set' || capability.error ? (
                <ShiningButton variant={variant} widthMode="intrinsic" onClick={manage}>
                  Payments Settings
                </ShiningButton>
              ) : (
                <ShiningButton
                  variant={variant}
                  widthMode="intrinsic"
                  disabled={blocked || disabled || running}
                  onClick={pay}
                >
                  {order.paymentStatus === 'failed' ? 'Retry payment' : 'Pay by UU'}
                </ShiningButton>
              ))}
            {((buyer && active && order.paymentStatus === 'processing') || error || blocked) && (
              <ShiningButton
                variant={variant}
                widthMode="intrinsic"
                disabled={running || (disabled && !error && !blocked)}
                onClick={refresh}
              >
                {error || blocked ? 'Refresh Order' : 'Refresh payment'}
              </ShiningButton>
            )}
          </div>
        )}
      </section>
      {paymentPanel && (
        <FadingDialog
          className={paymentStyles.dialog}
          data-payment-channel={channel}
          aria-labelledby="stripe-order-payment-title"
          onRequestClose={closePayment}
          focusAtTop
          dismissOnBackdrop={false}
        >
          <header className={paymentStyles.header}>
            <div>
              <h3 id="stripe-order-payment-title">Complete payment</h3>
              <p>Secure CAD payment powered by Stripe</p>
            </div>
            <DialogCloseButton
              className={paymentStyles.close}
              disabled={running || confirming}
              onClick={closePayment}
            />
          </header>
          {payment && (
            <div className={paymentStyles.total}>
              <span>Total to pay</span>
              <strong>{offerAmount(payment.totalCents)}</strong>
            </div>
          )}
          <StripeOrderPayment
            prepare={preparePayment}
            variant={variant}
            onBusyChange={setConfirming}
            onCancel={closePayment}
            onComplete={async () => {
              await onRefresh()
              setConfirming(false)
              setPaymentPanel(false)
              setBlocked(false)
              window.dispatchEvent(new Event('marketplace-orders-changed'))
            }}
          />
        </FadingDialog>
      )}
      {sellerPaymentBlocked && (
        <PaymentUnavailableDialog
          busy={contactingSeller}
          channel={channel}
          onClose={() => setSellerPaymentBlocked(false)}
          onContact={contactSeller}
        />
      )}
    </>
  )
}
