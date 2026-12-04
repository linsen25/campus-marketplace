import { LoadingFields } from '@/components/ui/data-loading-skeletons'
import { Elements, useStripe } from '@stripe/react-stripe-js'
import { useEffect, useRef, useState } from 'react'

import ShiningButton from '@/components/animata/button/shining-button'
import { CreditCard, LockKeyhole } from 'lucide-react'
import styles from '@/components/home/order-payment-ui.module.css'
import { getStripeClient } from '@/lib/stripe-client'

type Confirmation = { clientSecret: string; paymentIntentId: string }

function PaymentForm({
  clientSecret,
  onComplete,
  variant,
  onBusyChange,
}: {
  clientSecret: string
  onComplete: () => Promise<void>
  variant: 'purple' | 'green'
  onBusyChange?: (busy: boolean) => void
}) {
  const stripe = useStripe()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const mounted = useRef(true)
  useEffect(
    () => () => {
      mounted.current = false
    },
    []
  )
  const submit = async () => {
    if (!stripe || busy) return
    setBusy(true)
    onBusyChange?.(true)
    setError('')
    try {
      // The trusted server has already frozen this PaymentIntent's buyer-owned
      // PaymentMethod. Confirm it without Elements so checkout cannot replace
      // that bound instrument with newly entered card data.
      const result = await stripe.confirmCardPayment(clientSecret)
      if (result.error)
        throw new Error(
          'Payment could not be confirmed. Check the details and retry.'
        )
      if (!result.paymentIntent || result.paymentIntent.status !== 'succeeded')
        throw new Error(
          'Payment is still being confirmed. Refresh the Order before retrying.'
        )
      await onComplete()
    } catch (e) {
      if (mounted.current)
        setError(e instanceof Error ? e.message : 'Payment failed. Retry.')
    } finally {
      if (mounted.current) setBusy(false)
      onBusyChange?.(false)
    }
  }
  return (
    <div className={styles.paymentForm}>
      <div className={styles.method}>
        <CreditCard size={24} aria-hidden="true" />
        <div>
          <strong>Saved payment method</strong>
          <p>Using the payment method selected in Payment Settings.</p>
        </div>
      </div>
      {error && <p className={styles.error} role="alert">{error}</p>}
      <ShiningButton
        variant={variant}
        widthMode="full"
        disabled={busy || !stripe}
        loading={busy}
        onClick={submit}
      >
        {busy ? 'Confirming...' : 'Pay securely'}
      </ShiningButton>
      <p className={styles.security}>
        <LockKeyhole size={14} aria-hidden="true" />
        Payment does not release Seller funds.
      </p>
    </div>
  )
}

export function StripeOrderPayment({
  prepare,
  onComplete,
  onCancel,
  variant = 'purple',
  onBusyChange,
}: {
  prepare: () => Promise<Confirmation>
  onComplete: () => Promise<void>
  onCancel: () => void
  variant?: 'purple' | 'green'
  onBusyChange?: (busy: boolean) => void
}) {
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
  const [error, setError] = useState('')
  // The parent records the authoritative processing state while this dialog
  // awaits its first response. Capture the mount-time operation: later parent
  // projections may recreate the callback, but must neither start another
  // PaymentIntent preparation nor invalidate the first response.
  const initialPrepare = useRef(prepare)
  useEffect(() => {
    let active = true
    initialPrepare
      .current()
      .then((value) => {
        if (active) setConfirmation(value)
      })
      .catch((e) => {
        if (active)
          setError(
            e instanceof Error ? e.message : 'Unable to prepare payment.'
          )
      })
    return () => {
      active = false
    }
  }, [])
  if (error)
    return (
      <div>
        <p className={styles.error} role="alert">{error}</p>
        <ShiningButton variant={variant} widthMode="full" showArrow={false} onClick={onCancel}>
          Close
        </ShiningButton>
      </div>
    )
  if (!confirmation)
    return <LoadingFields label="Preparing secure payment" count={3} action />
  const stripe = getStripeClient()
  if (!stripe) return <p role="alert">Secure payment is unavailable.</p>
  return (
    <Elements
      stripe={stripe}
      options={{ clientSecret: confirmation.clientSecret, locale: 'en' }}
    >
      <PaymentForm
        clientSecret={confirmation.clientSecret}
        onComplete={onComplete}
        variant={variant}
        onBusyChange={onBusyChange}
      />
    </Elements>
  )
}
