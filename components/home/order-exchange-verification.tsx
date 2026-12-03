import { LoadingLine } from '@/components/ui/data-loading-skeletons'
import { ShieldAlert } from 'lucide-react'
import { useRef, useState } from 'react'

import type { useOrderFlow } from '@/hooks/use-order-flow'
import { HandoffError } from '@/lib/handoff'
import { actOnOrderFlow } from '@/lib/order-flow-api'
import type { FormalOrder } from '@/types/order'

import { BuyerHandoffCredential } from './handoff-credential'
import { HandoffScanner } from './handoff-scanner'
import { HandoffVerification } from './handoff-verification'
import { OrderCurrentStep } from './order-current-step'
import styles from './order-stage-page.module.css'

/**
 * External Meetup uses the same server-issued Handoff components as UU Pay.
 * The wrapper owns only Exchange presentation and Seller action reconciliation.
 * No QR, numeric credential, Order completion, or payment fact is generated here.
 */
export function OrderExchangeVerification({
  order,
  role,
  flow,
  onRefresh,
  onUpdated,
}: {
  order: FormalOrder
  role: 'buyer' | 'seller'
  flow: ReturnType<typeof useOrderFlow>
  onRefresh: () => Promise<void>
  onUpdated: (order: FormalOrder, serverTime: string) => void
}) {
  const [scannerOpen, setScannerOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [numericRetryAt, setNumericRetryAt] = useState<string>()
  const pending = useRef(false)
  const command = useRef<{ digest: string; id: string }>()
  const uncertain = useRef(false)
  const verifiedQr = useRef(false)
  const data = flow.data
  const interac = order.v2?.terms.paymentMethod === 'interac_etransfer'
  const receiptReady = !interac || data?.interac?.status === 'receipt_confirmed'
  const safe = order.lifecycle === 'open' &&
    order.v2?.terms.paymentMode === 'external' &&
    order.v2.terms.fulfillment === 'on_campus' &&
    !data?.fulfillment.cancellation?.state &&
    data?.fulfillment.agreement?.complete === true
  // The legacy fulfillment projection may still report handoffReady=false for External.
  // Buyer credentials and Seller verification are authorized by the live RPC.
  const ready = safe && !flow.error
  const paymentPending = interac && !receiptReady
  const canVerify = ready && receiptReady && !busy

  const reconcile = async () => {
    await onRefresh()
    await flow.refresh()
    uncertain.current = false
  }

  const verify = async (channel: 'code' | 'qr', credential: string) => {
    if (pending.current || !canVerify || role !== 'seller') return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      // An ambiguous network response must be reconciled before another write.
      if (uncertain.current) {
        await reconcile()
        throw new Error('Order refreshed. Review its current state before retrying.')
      }
      // Preserve the same client action for an identical in-flight handoff intent.
      const payload = JSON.stringify(['handoff', { channel, credential }])
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload))
      const digest = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')
      if (command.current?.digest !== digest)
        command.current = { digest, id: crypto.randomUUID() }
      await actOnOrderFlow(order.id, 'handoff', {
        channel,
        credential,
        clientActionId: command.current.id,
      })
      command.current = undefined
      if (channel === 'qr') {
        // Keep the success panel visible; Done closes the scanner and reconciles
        // the server-completed Order. The RPC has already committed its result.
        verifiedQr.current = true
      } else {
        await reconcile()
        setScannerOpen(false)
      }
    } catch (failure) {
      if (failure instanceof HandoffError && failure.code === 'numeric_temporarily_locked')
        setNumericRetryAt(failure.retryAt)
      uncertain.current = true
      try {
        await reconcile()
        if (failure instanceof HandoffError && failure.code === 'handoff_already_redeemed') {
          command.current = undefined
          setScannerOpen(false)
          return
        }
      } catch {
        // Keep the next mutation fenced behind a successful refresh.
      }
      const message = failure instanceof Error ? failure.message : 'Handoff verification failed. Refresh and retry.'
      setError(message)
      throw failure
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return (
    <section className={styles.exchangeVerification} aria-label="Exchange Verification"
      data-verification-waiting={paymentPending || (role === 'seller' && !ready) ? true : undefined}>
      {!paymentPending && <h4>Exchange Verification</h4>}
      {!data && !flow.error && <LoadingLine label="Loading server-issued handoff availability" width="100%" height={24} />}
      {flow.error && <p role="alert">{flow.error}</p>}
      {!paymentPending && (role === 'buyer' ? (
        <div className={styles.exchangeVerificationLive}>
          <BuyerHandoffCredential
            exchangeStyle={true}
            key={order.id}
            orderId={order.id}
            credential={ready ? data?.credential : null}
          />
        </div>
      ) : (
        <div className={styles.exchangeVerificationLive}>
          {ready && receiptReady ? (
            <>
              <HandoffVerification
                exchangeStyle={true}
                disabled={!canVerify}
                numericRetryAt={numericRetryAt}
                onOpenScanner={() => setScannerOpen(true)}
                onVerify={(code) => verify('code', code)}
              />
              {scannerOpen && (
                <HandoffScanner
                  key={order.id}
                  onClose={() => {
                    setScannerOpen(false)
                    if (verifiedQr.current) {
                      verifiedQr.current = false
                      void reconcile().catch(() => {
                        setError('Handoff verified. Refresh the Order to view Completed.')
                      })
                    }
                  }}
                  onVerify={(token) => verify('qr', token)}
                />
              )}
            </>
          ) : (
            <p role="status">
              {interac && !receiptReady
                ? 'Interac receipt confirmation is required before Seller verification.'
                : 'Waiting for server-issued handoff availability.'}
            </p>
          )}
        </div>
      ))}
      {paymentPending && (
        <div className={styles.exchangeInteracActions}>
          <OrderCurrentStep
            order={order}
            role={role}
            stage="exchange"
            readOnly={!safe}
            stageTitle="Interac e-Transfer"
            flow={flow}
            onRefresh={onRefresh}
            onUpdated={onUpdated}
          />
        </div>
      )}
      {error && <p className={styles.exchangeVerificationError} role="alert">{error}</p>}
      {!paymentPending && interac && receiptReady && (
        <p className={styles.interacReceiptNotice} role="status">Seller confirmed receipt. Only share or verify the handoff code after inspecting and exchanging the item.</p>
      )}
      {!paymentPending && <p className={styles.exchangeVerificationSafety}>
        <ShieldAlert size={17} aria-hidden={true} />
        <span>
          Verify only after the in-person exchange. External payments are not protected by UU.
        </span>
      </p>}
    </section>
  )
}
