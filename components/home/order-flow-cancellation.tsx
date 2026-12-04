import { LoadingLine } from '@/components/ui/data-loading-skeletons'
import { useId, useRef, useState } from 'react'
import { AlertTriangle, Check, ChevronDown, ChevronUp, PackageX, ShieldAlert } from 'lucide-react'

import ShiningButton from '@/components/animata/button/shining-button'
import { DialogCloseButton } from '@/components/ui/dialog-close-button'
import { FadingDialog } from '@/components/ui/fading-dialog'
import type { useOrderFlow } from '@/hooks/use-order-flow'
import { offerAmount } from '@/lib/offer-amount'
import { actOnOrderFlow } from '@/lib/order-flow-api'
import { cancelOrder } from '@/lib/orders-api'
import type { FormalOrder } from '@/types/order'

import pageStyles from './order-stage-page.module.css'

/** The server projection owns availability, accepted intent and money disposition. */
// eslint-disable-next-line complexity -- Explicit role/fulfillment/cutoff/receipt branches keep settlement authority on the server.
export function OrderFlowCancellation({
  order,
  role,
  flow,
  onRefresh,
  onUpdated,
  onCancelled,
}: {
  order: FormalOrder
  role: 'buyer' | 'seller'
  flow: ReturnType<typeof useOrderFlow>
  onRefresh: () => Promise<void>
  onUpdated: (order: FormalOrder, serverTime: string) => void
  onCancelled: (order: FormalOrder, serverTime: string) => void
}) {
  const disclosureId = useId()
  const [open, setOpen] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [reasonOpen, setReasonOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [acknowledged, setAcknowledged] = useState(false)
  const lock = useRef(false)
  const needsRead = useRef(false)
  const command = useRef<{ digest: string; id: string }>()
  const state = flow.data?.fulfillment.cancellation
  const terms = order.v2!.terms
  const campus = terms.fulfillment === 'on_campus'
  const courier = !campus && terms.deliveryMethod === 'courier'
  const started = Boolean(state?.deliveryStartedAt)
  const refundRequest =
    role === 'buyer' && started && ['seller_fault', 'mutual'].includes(reason)
  const reconcile = async () => {
    await onRefresh()
    await flow.refresh()
    needsRead.current = false
    setAcknowledged(false)
    setError('')
  }
  const execute = async (response?: 'agree' | 'dispute') => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      if (needsRead.current) {
        await reconcile()
        return
      }
      const digest = JSON.stringify([response || 'cancel', reason, note.trim()])
      if (command.current?.digest !== digest)
        command.current = { digest, id: crypto.randomUUID() }
      if (response) {
        await actOnOrderFlow(order.id, 'respond-cancellation', {
          response,
          clientActionId: command.current.id,
        })
      } else if (refundRequest) {
        await actOnOrderFlow(order.id, 'request-cancellation', {
          reason,
          note: note.trim(),
          clientActionId: command.current.id,
        })
      } else {
        const result = await cancelOrder(
          order.id,
          reason,
          note.trim(),
          command.current.id
        )
        // A pending cancellation stays on this Order, rather than navigating to History.
        if (result.order.lifecycle === 'cancelled')
          onCancelled(result.order, result.serverTime)
        else onUpdated(result.order, result.serverTime)
      }
      setAcknowledged(true)
      setOpen(false)
      needsRead.current = true
      await reconcile()
      command.current = undefined
    } catch (failure) {
      needsRead.current = true
      try {
        await reconcile()
      } catch {
        /* Read before an uncertain write is retried. */
      }
      setError(
        failure instanceof Error
          ? failure.message
          : 'Unable to refresh cancellation. Retry refreshing this Order.'
      )
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  let explanation =
    'You can cancel until handoff is verified. A paid cancellation releases the item amount and Buyer Protection fee in full. No monetary cancellation penalty applies.'
  if (courier)
    explanation =
      'You can cancel before authoritative shipment. A paid cancellation releases the item amount, Delivery fee and Buyer Protection fee in full. After shipment, ordinary cancellation is closed.'
  else if (!campus && !started)
    explanation =
      'You can cancel before handoff. Before the Seller starts delivery, a paid cancellation releases the item amount, Delivery fee and Buyer Protection fee in full. No delivery compensation applies.'
  else if (!campus && role === 'buyer')
    explanation =
      'You can request cancellation before handoff. After delivery starts, an ordinary Buyer cancellation releases the item amount and Buyer Protection fee; the Delivery fee compensates the Seller. You may request a full refund for a Seller issue or mutual cancellation. Seller agreement resolves it; disagreement holds settlement for Case review.'
  else if (!campus)
    explanation =
      'You can cancel before handoff. If you cancel, the Buyer receives a full release including the Delivery fee; no delivery compensation applies. You may agree to a Buyer full-refund request or dispute it. Disputed settlement remains held for Case review.'
  if (order.lifecycle !== 'open')
    explanation =
      'This Order is closed. Normal cancellation is no longer available.'
  else if (
    flow.data?.fulfillment.handoffConfirmedAt ||
    flow.data?.fulfillment.protectionStartedAt
  )
    explanation =
      'Handoff or receipt has been confirmed. Normal cancellation is no longer available. Use Protection / Case if there is a problem.'
  else if (courier && flow.data?.courier?.shippedAt)
    explanation =
      'Shipment has been recorded. Normal cancellation is no longer available. Problems follow the shipment / Protection / Case flow.'
  if (order.v2?.terms.paymentMode === 'external' && order.lifecycle === 'open')
    explanation =
      flow.data?.fulfillment.externalExchange?.status &&
      flow.data.fulfillment.externalExchange.status !== 'awaiting_both'
        ? 'An external exchange has been attested. Ordinary cancellation and automatic inventory release are no longer available. UU cannot verify, reverse, refund, or protect external payments.'
        : 'You may cancel before either participant confirms the external exchange. UU did not process a payment and cannot issue a refund.'
  const options =
    role === 'buyer'
      ? [
          { value: 'buyer_changed_mind', label: 'Changed my mind' },
          { value: 'buyer_payment_issue', label: 'Payment issue' },
          { value: 'buyer_scheduling_issue', label: 'Scheduling issue' },
          { value: 'other', label: 'Other' },
        ]
      : [
          { value: 'seller_item_unavailable', label: 'Item unavailable' },
          { value: 'seller_scheduling_issue', label: 'Scheduling issue' },
          { value: 'seller_terms_issue', label: 'Terms need to change' },
          { value: 'other', label: 'Other' },
        ]
  if (role === 'buyer' && started && !courier)
    options.push(
      {
        value: 'seller_fault',
        label: 'Request full refund: Seller / item / delivery issue',
      },
      { value: 'mutual', label: 'Request mutual full-refund cancellation' }
    )
  const confirmationLabel = refundRequest
    ? 'Request full refund'
    : 'Confirm cancellation'
  const canSubmit =
    !busy &&
    !acknowledged &&
    Boolean(reason) &&
    (reason !== 'other' || Boolean(note.trim()))
  const canReview =
    order.lifecycle === 'open' && Boolean(state?.canCancel) && !acknowledged
  const canRespond =
    order.lifecycle === 'open' &&
    state?.state === 'awaiting_seller' &&
    role === 'seller'
  const channelVariant = order.listingProvenance?.channel === 'shop' ? 'green' : 'purple'
  return (
    <section className={pageStyles.cancelLayout} aria-label="Cancel Order">
      <div className={pageStyles.cancelLayoutHeader}>
        <h4 className={pageStyles.cancelLayoutTitle}>
          <AlertTriangle size={18} aria-hidden="true" />
          Cancel order
        </h4>
        {canReview && (
          <span className={pageStyles.cancelReviewButton}>
            <ShiningButton
              variant="red"
              showArrow={false}
              disabled={busy}
              ariaExpanded={open}
              ariaControls={disclosureId}
              onClick={() => setOpen((value) => !value)}
            >
              <span className={pageStyles.cancelLayoutToggle}>
                {open ? 'Collapse' : 'Review cancellation'}
                {open ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
              </span>
            </ShiningButton>
          </span>
        )}
      </div>
      {order.lifecycle !== 'open' && (
        <p className={pageStyles.cancelLayoutNotice}>
          This Order is closed. Normal cancellation is no longer available.
        </p>
      )}
      {state?.state === 'payment_pending' && (
        <p className={pageStyles.cancelLayoutNotice}>
          Cancellation pending while payment is being confirmed. No retry is needed.
        </p>
      )}
      {state?.state === 'awaiting_seller' && (
        <p className={pageStyles.cancelLayoutNotice}>
          Full-refund cancellation requested. Fulfillment is paused pending the Seller's response.
          {state.note ? ` ${state.note}` : ''}
        </p>
      )}
      {state?.state === 'disputed' && (
        <p className={pageStyles.cancelLayoutNotice}>
          Settlement is held for Case review. No delivery compensation or sale payout is released.
        </p>
      )}
      {state?.settlement && (
        <p className={pageStyles.cancelLayoutNotice}>
          Cancellation settlement authorized: Buyer release{' '}
          {offerAmount(state.settlement.buyerReleaseCents)}
          {state.settlement.sellerDeliveryCompensationCents > 0
            ? `; Seller delivery compensation ${offerAmount(state.settlement.sellerDeliveryCompensationCents)}`
            : ''}
          . Platform retains no Buyer Protection fee. Provider execution is not integrated.
        </p>
      )}
      {acknowledged && !state?.state && (
        <p className={pageStyles.cancelLayoutNotice}>
          Cancellation request acknowledged. Refreshing authoritative Order state.
        </p>
      )}
      {!state && order.lifecycle === 'open' && (
        <p className={pageStyles.cancelLayoutNotice}>
          {flow.error ? 'Cancellation rules are unavailable until the Order is refreshed.' : <LoadingLine label="Loading authoritative cancellation rules" width="100%" />}
        </p>
      )}
      {error && (
        <div className={pageStyles.cancelLayoutNotice} role="alert">
          <p>{error}</p>
          <ShiningButton
            variant={channelVariant}
            desktopAppearance
            disabled={busy}
            loading={busy}
            onClick={async () => {
              if (lock.current) return
              lock.current = true
              setBusy(true)
              try { await reconcile() }
              catch { setError('Unable to refresh cancellation. Please retry.') }
              finally { lock.current = false; setBusy(false) }
            }}
          >
            Refresh cancellation
          </ShiningButton>
        </div>
      )}
      {((open && canReview) || canRespond) && (
        <div id={disclosureId} className={pageStyles.cancelLayoutColumns} aria-label="Cancellation review">
          <div className={pageStyles.cancelLayoutCard}>
            <h5 className={pageStyles.cancelLayoutCardTitle}>
              <AlertTriangle size={18} aria-hidden="true" />
              Cancellation consequences
            </h5>
            <p className={pageStyles.cancelLayoutDescription}>
              {refundRequest
                ? 'This requests Seller agreement. Choosing a reason does not establish fault or award a refund. A dispute holds settlement for Case review.'
                : explanation}
            </p>
            <div className={pageStyles.cancelLayoutRule} />
            <div className={pageStyles.cancelLayoutFact}>
              <ShieldAlert size={20} aria-hidden="true" />
              <div>
                <strong>{terms.paymentMode === 'external' ? 'External payment' : 'Payment and settlement'}</strong>
                <p>
                  {terms.paymentMode === 'external'
                    ? 'Cash and e-Transfer are paid outside UU. UU cannot verify the payment or issue a refund.'
                    : 'Any refund, payout or protection outcome follows the current authoritative payment and cancellation status.'}
                </p>
              </div>
            </div>
            <div className={pageStyles.cancelLayoutFact}>
              <PackageX size={20} aria-hidden="true" />
              <div>
                <strong>Order reservation</strong>
                <p>When cancellation is completed, the order reservation changes according to its server-confirmed status.</p>
              </div>
            </div>
          </div>
          <div className={pageStyles.cancelLayoutCard}>
            <h5 className={pageStyles.cancelLayoutCardTitle}>Cancellation details</h5>
            {canRespond ? (
              <>
                <p className={pageStyles.cancelLayoutDescription}>
                  Review the Buyer request. Agreement authorizes a full refund; a dispute holds settlement for Case review.
                </p>

              </>
            ) : (
              <>
                <fieldset className={pageStyles.cancelLayoutForm} disabled={busy}>
                  <label className={pageStyles.cancelLayoutField}>
                    <span>Reason for cancellation</span>
                    <span
                      className={pageStyles.cancelLayoutSelectWrap}
                      onBlur={(event) => {
                        if (!event.currentTarget.contains(event.relatedTarget)) setReasonOpen(false)
                      }}
                    >
                      <button
                        type="button"
                        className={pageStyles.cancelReasonTrigger}
                        aria-expanded={reasonOpen}
                        aria-haspopup="menu"
                        onKeyDown={(event) => {
                          if (event.key === 'Escape') setReasonOpen(false)
                        }}
                        onClick={() => setReasonOpen((value) => !value)}
                      >
                        <span>{options.find((option) => option.value === reason)?.label ?? 'Select a reason'}</span>
                        {reasonOpen ? <ChevronUp size={17} aria-hidden="true" /> : <ChevronDown size={17} aria-hidden="true" />}
                      </button>
                      {reasonOpen && (
                        <span className={pageStyles.cancelReasonMenu} role="menu" aria-label="Cancellation reasons">
                          {options.map((option) => (
                            <button
                              key={option.value}
                              type="button"
                              className={pageStyles.cancelReasonOption}
                              role="menuitemradio"
                              aria-checked={reason === option.value}
                              onClick={() => { setReason(option.value); setReasonOpen(false) }}
                            >
                              <span>{option.label}</span>
                              {reason === option.value && <Check size={16} aria-hidden="true" />}
                            </button>
                          ))}
                        </span>
                      )}
                    </span>
                  </label>
                  <label className={pageStyles.cancelLayoutField}>
                    <span>Additional note {reason === 'other' ? '(required)' : '(optional)'}</span>
                    <textarea
                      rows={3}
                      maxLength={1000}
                      value={note}
                      onChange={(event) => setNote(event.target.value)}
                      placeholder="Tell us what happened..."
                    />
                  </label>
                </fieldset>
                {!reason && (
                  <p className={pageStyles.cancelReasonHelp}>Select a reason to enable cancellation.</p>
                )}
                {reason === 'other' && !note.trim() && (
                  <p className={pageStyles.cancelReasonHelp}>Add a note when choosing Other.</p>
                )}

              </>
            )}
          </div>
          {canRespond ? (
            <div className={pageStyles.cancelLayoutActions}>
              <ShiningButton
                variant={channelVariant}
                desktopAppearance={true}
                showArrow={false}
                disabled={busy || acknowledged}
                loading={busy}
                onClick={() => execute('agree')}
              >
                Agree to full refund
              </ShiningButton>
              <ShiningButton
                variant="red"
                desktopAppearance={true}
                showArrow={false}
                disabled={busy || acknowledged}
                loading={busy}
                onClick={() => execute('dispute')}
              >
                Dispute
              </ShiningButton>
            </div>
          ) : (
            <div className={pageStyles.cancelLayoutActions}>
              <ShiningButton
                variant={channelVariant}
                desktopAppearance={true}
                showArrow={false}
                disabled={busy}
                onClick={() => setOpen(false)}
              >
                Keep Order
              </ShiningButton>
              <ShiningButton
                variant="red"
                desktopAppearance={true}
                showArrow={false}
                disabled={!canSubmit}
                loading={busy}
                onClick={() => setConfirmOpen(true)}
              >
                Continue
              </ShiningButton>
            </div>
          )}
        </div>
      )}
      {confirmOpen && (
        <FadingDialog
          className={pageStyles.cancellationDialog}
          data-order-channel={order.listingProvenance?.channel === 'shop' ? 'shop' : 'resale'}
          aria-labelledby={`${disclosureId}-confirm-title`}
          onRequestClose={() => !busy && setConfirmOpen(false)}
          focusAtTop={true}
        >
          <header className={pageStyles.cancellationDialogHeader}>
            <DialogCloseButton
              className={pageStyles.cancellationDialogClose}
              disabled={busy}
              onClick={() => setConfirmOpen(false)}
            />
            <span className={pageStyles.cancellationDialogWarning}>
              <AlertTriangle size={26} aria-hidden="true" />
            </span>
            <h2 id={`${disclosureId}-confirm-title`}>
              {refundRequest ? 'Request a full refund?' : 'Cancel this order?'}
            </h2>
            <p>Please review your cancellation details.</p>
          </header>
          <div className={pageStyles.cancellationDialogBody}>
            <dl className={pageStyles.cancellationDialogSummary}>
              <div>
                <dt>Product</dt>
                <dd>{order.snapshot.listing.title}</dd>
              </div>
              <div>
                <dt>Cancellation reason</dt>
                <dd>{options.find((option) => option.value === reason)?.label}</dd>
              </div>
              {note.trim() && (
                <div>
                  <dt>Additional note</dt>
                  <dd>{note.trim()}</dd>
                </div>
              )}
              <div>
                <dt>Payment and settlement</dt>
                <dd>
                  {refundRequest
                    ? 'This sends a request for Seller agreement; it does not approve a refund automatically.'
                    : explanation}
                </dd>
              </div>
            </dl>
          </div>
          <footer className={pageStyles.cancellationDialogActions}>
            <ShiningButton
              variant={channelVariant}
              desktopAppearance={true}
              showArrow={false}
              disabled={busy}
              onClick={() => setConfirmOpen(false)}
            >
              Keep Order
            </ShiningButton>
            <ShiningButton
              variant="red"
              desktopAppearance={true}
              disabled={!canSubmit}
              loading={busy}
              onClick={() => execute()}
            >
              {confirmationLabel}
            </ShiningButton>
          </footer>
        </FadingDialog>
      )}
    </section>
  )
}
