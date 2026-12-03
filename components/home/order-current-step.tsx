import { LoadingLine, LoadingFields } from '@/components/ui/data-loading-skeletons'
import { Copy, ShieldAlert } from 'lucide-react'
import { useRef, useState } from 'react'

import { offerAmount } from '@/lib/offer-amount'

import ShiningButton from '@/components/animata/button/shining-button'
import actionStyles from '@/components/listings/card-actions.module.css'
import GlideSelect from '@/components/ui/GlideSelect'
import { StatefulButton } from '@/components/velora/stateful-button'
import type { useOrderFlow } from '@/hooks/use-order-flow'
import { HandoffError } from '@/lib/handoff'
import type { CurrentOrderStep } from '@/lib/order-current-step'
import {
  actOnOrderFlow,
  canActOnOrderFlow,
  orderFlowActionUsesClientActionId,
} from '@/lib/order-flow-api'
import type { FormalOrder } from '@/types/order'

import workspace from '../listings/listing-workspace.module.css'

import { BuyerHandoffCredential } from './handoff-credential'
import { HandoffScanner } from './handoff-scanner'
import { HandoffVerification } from './handoff-verification'
import { OrderCampusPayment } from './order-campus-payment'
import { CourierShipmentForm, DeliveryAddressForm } from './order-flow-actions'
import pageStyles from './order-stage-page.module.css'
import profile from './profile.module.css'

const cancellationCopy: Record<string, string> = {
  disputed:
    'Cancellation is disputed. Settlement is held for Case review; fulfillment and payout cannot proceed.',
  awaiting_seller:
    'Full-refund cancellation requested. Waiting for the Seller response; fulfillment is paused.',
  payment_pending:
    'Cancellation requested. Payment is still being confirmed. You do not need to retry. If payment completes, cancellation settlement will be authorized automatically.',
  finalized: 'Cancellation settlement authorized. Refreshing the closed Order.',
}
export function PrivateAddress({
  address,
}: {
  address: NonNullable<ReturnType<typeof useOrderFlow>['data']>['checkout']
}) {
  if (!address?.address) return null
  const value = address.address
  return (
    <section aria-label="Delivery destination">
      <h5>Delivery destination</h5>
      <p>{value.recipient_name}</p>
      <p>
        {value.street}
        {value.unit ? ` · ${value.unit}` : ''}
      </p>
      <p>
        {value.city}, {value.province_code} · {value.postal_code}
      </p>
      {value.phone && <p>Phone: {value.phone}</p>}
      {value.instructions && <p>Delivery instructions: {value.instructions}</p>}
    </section>
  )
}

// eslint-disable-next-line complexity -- Explicit authoritative stage and participant branches; no local lifecycle transitions.
export function OrderCurrentStep({
  order,
  role,
  stage,
  readOnly = false,
  stageTitle,
  flow,
  onRefresh,
  onUpdated,
}: {
  order: FormalOrder
  role: 'buyer' | 'seller'
  flow: ReturnType<typeof useOrderFlow>
  stage: CurrentOrderStep
  readOnly?: boolean
  stageTitle?: string
  onRefresh: () => Promise<void>
  onUpdated: (order: FormalOrder, serverTime: string) => void
}) {
  const [blocked, setBlocked] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const refreshLock = useRef(false)
  const [error, setError] = useState('')
  const [addressDirty, setAddressDirty] = useState(false)
  const [reason, setReason] = useState('')
  const [paymentReference, setPaymentReference] = useState('')
  const [copiedInteracEmail, setCopiedInteracEmail] = useState(false)
  const [scannerOpen, setScannerOpen] = useState(false)
  const [numericRetryAt, setNumericRetryAt] = useState<string>()
  const busy = useRef(false)
  const needsReconciliation = useRef(false)
  const command = useRef<{ digest: string; id: string }>()
  const data = flow.data
  const terms = order.v2!.terms
  const buyer = role === 'buyer'
  const agreementCard = stage === 'review' && !readOnly && Boolean(data?.fulfillment.agreement)
  const refresh = async () => {
    await onRefresh()
    await flow.refresh()
    needsReconciliation.current = false
    setBlocked(false)
    setError('')
  }
  // eslint-disable-next-line complexity -- Role, payment and cancellation fences are independent safety checks.
  const act = async (
    action: Parameters<typeof actOnOrderFlow>[1],
    body: Record<string, unknown> = {}
  ) => {
    if (busy.current || readOnly) return
    // An uncertain receipt is recoverable, but never a reason to repeat a write blindly.
    if (needsReconciliation.current) {
      busy.current = true
      setBlocked(true)
      try {
        await refresh()
        if (action === 'confirm-agreement') {
          setError('Order refreshed. If still unconfirmed, click Confirm Agreement again.')
          return
        }
        throw new Error(
          'Order refreshed. Review the current step before retrying.'
        )
      } finally {
        busy.current = false
        setBlocked(false)
      }
    }
    const paidAction =
      action === 'handoff' ||
      action === 'shipment' ||
      action === 'start-delivery' ||
      action === 'received' ||
      action === 'case'
    const externalMeetupHandoff =
      action === 'handoff' &&
      terms.paymentMode === 'external' &&
      terms.fulfillment === 'on_campus'
    if (
      busy.current ||
      blocked ||
      !data ||
      Boolean(data?.fulfillment.cancellation?.state) ||
      order.lifecycle !== 'open' ||
      !canActOnOrderFlow(role, action) ||
      (paidAction && !externalMeetupHandoff && order.paymentStatus !== 'paid')
    )
      return
    if (
      !paidAction &&
      action !== 'confirm-agreement' &&
      !['pending', 'failed'].includes(order.paymentStatus)
    )
      return
    busy.current = true
    setBlocked(true)
    setError('')
    try {
      // Fingerprint the existing idempotency intent without retaining raw credentials.
      const input = JSON.stringify([action, body])
      const digest =
        action === 'handoff'
          ? Array.from(
              new Uint8Array(
                await crypto.subtle.digest(
                  'SHA-256',
                  new TextEncoder().encode(input)
                )
              ),
              (value) => value.toString(16).padStart(2, '0')
            ).join('')
          : input
      if (command.current?.digest !== digest)
        command.current = { digest, id: crypto.randomUUID() }
      await actOnOrderFlow(order.id, action, {
        ...body,
        ...(orderFlowActionUsesClientActionId(action)
          ? { clientActionId: command.current.id }
          : {}),
      })
      // A write receipt is not a locally fabricated final Order state.
      await refresh()
      command.current = undefined
    } catch (failure) {
      if (
        action === 'handoff' &&
        failure instanceof HandoffError &&
        failure.code === 'numeric_temporarily_locked'
      )
        setNumericRetryAt(failure.retryAt)
      needsReconciliation.current = true
      try {
        await refresh()
        if (
          action === 'handoff' &&
          failure instanceof HandoffError &&
          failure.code === 'handoff_already_redeemed'
        ) {
          command.current = undefined
          return
        }
      } catch {
        // The retry/Refresh entry point will reconcile before another mutation.
      }
      setError(
        failure instanceof Error
          ? failure.message
          : 'Unable to refresh this operation. Refresh the Order before retrying.'
      )
      throw failure
    } finally {
      busy.current = false
      setBlocked(false)
    }
  }
  const titles = {
    cancelled: 'Order cancelled',
    cancellation: 'Cancellation pending',
    delivery: buyer ? 'Waiting for Seller delivery' : 'Prepare delivery',
    checkout: buyer
      ? 'Delivery checkout'
      : 'Waiting for Buyer checkout / payment',
    completed: 'Completed',
    expired: 'Order expired',
    exchange: 'Confirm exchange',
    handoff: buyer ? 'Inspect / Handoff' : 'Fulfillment / Verify Buyer handoff',
    inspect: buyer ? 'Meet / Inspect item' : 'Waiting for Buyer inspection',
    loading: '',
    payment: buyer ? 'Payment' : 'Waiting for Buyer payment',
    protection: 'Protection',
    review: 'Agreement',
    shipment: buyer ? 'Waiting for shipment / receipt' : 'Courier fulfillment',
  }
  if (stage === 'shipment' && data?.courier?.state === 'shipped') {
    titles.shipment = buyer
      ? 'Confirm receipt'
      : 'Waiting for delivery / receipt'
  }
  const interac = data?.interac
  const interacReceivingEmail = data?.interacReceivingEmail
  const interacReceivingEmailState = data?.interacReceivingEmailState
  const isInterac =
    terms.paymentMode === 'external' &&
    terms.paymentMethod === 'interac_etransfer'
  const externalMeetup =
    terms.paymentMode === 'external' && terms.fulfillment === 'on_campus'
  const meetupInterac = stage === 'exchange' && externalMeetup && isInterac
  const externalMeetupHandoff =
    stage === 'exchange' &&
    externalMeetup &&
    (!isInterac || interac?.status === 'receipt_confirmed')
  return (
    <>
      <section
        className={`${profile.panel} ${pageStyles.currentAction}`}
        aria-label="Current Action"
        data-current-step={stage}
      >
        <h4>{flow.error ? 'Current step unavailable' : stage === 'loading' ? <LoadingLine label="Loading current step" width="12rem" height={22} /> : stageTitle || titles[stage]}</h4>
        {readOnly && !meetupInterac && (
          <p>
            Check the item and meetup details before exchanging. Inspect the
            item in person, and make sure the Seller has received payment before
            verifying handoff. Cash and e-Transfer payments are not protected by
            UU.
          </p>
        )}
        {!flow.error && order.v2?.terms.paymentMode === 'external' && stage !== 'review' && (
          <>
            {!meetupInterac && <p>
              Cash and e-Transfer payments happen directly between participants;
              UU cannot verify, refund or protect these payments. Confirm
              receipt before handoff verification.
            </p>}
            {stage === 'inspect' && (
              <p>
                Meet at the agreed location and time. Inspect the item before
                proceeding to Confirm exchange.
              </p>
            )}
            {meetupInterac && interac && (
              <section className={pageStyles.interacPaymentCard} aria-label="Interac payment status">
                <div className={pageStyles.interacAmount}>
                  <span>{buyer ? 'Amount to transfer' : 'Expected amount'}</span>
                  <strong>{offerAmount(terms.itemAmountCents)}</strong>
                </div>
                {buyer && interac.status === 'pending' && (
                  <>
                    <div className={pageStyles.interacEmail}>
                      <span>Seller receiving email</span>
                      {interacReceivingEmailState === 'unavailable' ? (
                        <p role="alert">Unable to load the receiving email. Refresh the Order to retry. Do not use an unverified account email.</p>
                      ) : interacReceivingEmail ? (
                        <div className={pageStyles.interacEmailValue}>
                          <strong>{interacReceivingEmail}</strong>
                          <button type="button" aria-label="Copy receiving email" onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(interacReceivingEmail)
                              setCopiedInteracEmail(true)
                            } catch {
                              setCopiedInteracEmail(false)
                            }
                          }}>
                            <Copy size={16} aria-hidden="true" />
                            {copiedInteracEmail ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                      ) : (
                        <p role="status">The Seller has not configured a verified receiving email for this Order. Confirm the recipient directly before paying.</p>
                      )}
                    </div>
                    <div className={pageStyles.interacSafetyNote}>
                      <ShieldAlert size={20} aria-hidden="true" />
                      <div>
                        <strong>Before sending payment</strong>
                        <p>Inspect the item in person and verify the recipient. Interac transfers are made outside UU and are not protected by UU.</p>
                      </div>
                    </div>
                    <details className={pageStyles.interacReference}>
                      <summary>Transfer confirmation number (optional)</summary>
                      <label className={workspace.field}>
                        Transfer confirmation number
                        <input
                          value={paymentReference}
                          maxLength={120}
                          placeholder="Bank confirmation number, if available"
                          aria-describedby="interac-reference-help"
                          onChange={(event) => setPaymentReference(event.target.value)}
                        />
                        <span id="interac-reference-help">If your bank provides a transfer confirmation number, you may enter it here for your records. Leave blank if unsure. Never enter passwords or security answers.</span>
                      </label>
                    </details>
                    {!readOnly && (
                      <ShiningButton
                        variant={order.listingProvenance?.channel === 'shop' ? 'green' : 'purple'}
                        widthMode="full"
                        showArrow={false}
                        disabled={blocked || refreshing}
                        loading={blocked || refreshing}
                        onClick={async () => {
                          try { await act('report-interac-payment', { reference: paymentReference.trim() }) }
                          catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to record your payment report. Review the Order and retry.') }
                        }}
                      >
                        I&apos;ve sent the transfer
                      </ShiningButton>
                    )}
                    <p className={pageStyles.interacHint}>After the Seller confirms receipt, your QR code and 6-digit handoff code will become available.</p>
                  </>
                )}
                {interac.status === 'pending' && !buyer && (
                  <>
                    <div className={pageStyles.interacSafetyNote} role="status">
                      <ShieldAlert size={20} aria-hidden="true" />
                      <div>
                        <strong>Waiting for buyer payment report</strong>
                        <p>Check your bank account after the Buyer sends the transfer. Never confirm receipt based only on a screenshot or a message.</p>
                      </div>
                    </div>
                    <p className={pageStyles.interacHint}>After you confirm receipt, you can scan the Buyer’s QR code or enter their 6-digit handoff code.</p>
                  </>
                )}
                {interac.status === 'payment_reported' && (
                  <>
                    <div className={pageStyles.interacSafetyNote} role="status">
                      <ShieldAlert size={20} aria-hidden="true" />
                      <div>
                        <strong>{buyer ? 'Waiting for Seller confirmation' : 'Buyer has reported sending payment'}</strong>
                        <p>{buyer ? 'Do not send another transfer. Your QR code and 6-digit handoff code become available after the Seller confirms receipt.' : 'Check your bank account and confirm receipt of the correct amount. You can then scan the Buyer’s QR code or enter their 6-digit handoff code.'}</p>
                      </div>
                    </div>
                    {!buyer && !readOnly && (
                      <ShiningButton
                        variant={order.listingProvenance?.channel === 'shop' ? 'green' : 'purple'}
                        widthMode="full"
                        showArrow={false}
                        disabled={blocked || refreshing}
                        loading={blocked || refreshing}
                        onClick={async () => {
                          try { await act('confirm-interac-receipt') }
                          catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to record receipt. Review the Order and retry.') }
                        }}
                      >
                        Confirm receipt
                      </ShiningButton>
                    )}
                    <p className={pageStyles.interacHint}>UU does not verify, reverse or protect external payments.</p>
                  </>
                )}
              </section>
            )}
            {stage === 'exchange' && !meetupInterac && isInterac && interac && (
              <section aria-label="Interac payment status">
                {interac.status === 'pending' &&
                  (buyer ? (
                    <>
                      <p>
                        Report only a payment you sent. UU does not verify or
                        reverse an Interac transfer.
                      </p>
                      {interacReceivingEmailState === 'unavailable' ? (
                        <p role="alert">
                          Unable to load the Seller&apos;s Interac receiving
                          email. Refresh to retry; do not substitute an account
                          email.
                        </p>
                      ) : interacReceivingEmail ? (
                        <p>
                          Send to <strong>{interacReceivingEmail}</strong>{' '}
                          <button
                            type="button"
                            onClick={() => {
                              if (!navigator.clipboard) {
                                setCopiedInteracEmail(false)
                                return
                              }
                              navigator.clipboard
                                .writeText(interacReceivingEmail)
                                .then(() => setCopiedInteracEmail(true))
                                .catch(() => setCopiedInteracEmail(false))
                            }}
                          >
                            {copiedInteracEmail ? 'Copied' : 'Copy email'}
                          </button>
                        </p>
                      ) : (
                        <p role="status">
                          The Seller has not configured a verified Interac
                          receiving email for this Order.
                        </p>
                      )}
                      <label className={workspace.field}>
                        Optional payment reference
                        <input
                          value={paymentReference}
                          maxLength={120}
                          onChange={(event) =>
                            setPaymentReference(event.target.value)
                          }
                        />
                      </label>
                      {!readOnly && (
                        <ShiningButton
                          variant={order.listingProvenance?.channel === 'shop' ? 'green' : 'purple'}
                          desktopAppearance={true}
                          disabled={blocked}
                          loading={blocked}
                          onClick={() =>
                            act('report-interac-payment', {
                              reference: paymentReference.trim(),
                            })
                          }
                        >
                          Report payment
                        </ShiningButton>
                      )}
                    </>
                  ) : (
                    <p role="status">
                      Waiting for the Buyer to report the Interac payment.
                    </p>
                  ))}
                {interac.status === 'payment_reported' &&
                  (buyer ? (
                    <p role="status">
                      Payment reported. Waiting for Seller confirmation.
                    </p>
                  ) : (
                    <>
                      <p>
                        Buyer payment reported. Confirm only after you received
                        the Interac payment.
                      </p>
                      {!readOnly && (
                        <ShiningButton
                          variant={order.listingProvenance?.channel === 'shop' ? 'green' : 'purple'}
                          desktopAppearance={true}
                          disabled={blocked}
                          loading={blocked}
                          onClick={() => act('confirm-interac-receipt')}
                        >
                          Confirm receipt
                        </ShiningButton>
                      )}
                    </>
                  ))}
                {interac.status === 'receipt_confirmed' && (
                  <p role="status">
                    Interac payment report and Seller receipt confirmation are
                    recorded. Confirm the exchange only after it occurred.
                  </p>
                )}
              </section>
            )}
            {stage === 'exchange' &&
              data?.fulfillment.externalExchange &&
              (!isInterac || interac?.status === 'receipt_confirmed') &&
              (data.fulfillment.externalExchange.status === 'disputed' ? (
                <p role="status">
                  External exchange disputed. The Listing remains held. This
                  report does not create UU payment protection or a financial
                  settlement.
                </p>
              ) : externalMeetup ? (
                <p>
                  The Seller must verify the Buyer&apos;s QR code or six-digit
                  handoff code after the in-person exchange. This verification
                  completes the external Order; it does not verify a Cash or
                  Interac payment.
                </p>
              ) : null)}
          </>
        )}
        {stage === 'review' && !readOnly && data?.fulfillment.agreement && (
          <>
            {data.fulfillment.agreement.complete ? (
              <p>Both parties have confirmed the frozen Agreement.</p>
            ) : (
              <>
                <div className={pageStyles.agreementConfirmationRows}>
                  <p><span>Buyer</span><span data-confirmed={Boolean(data.fulfillment.agreement.buyerConfirmedAt)}>
                    {data.fulfillment.agreement.buyerConfirmedAt ? 'Confirmed' : 'Not confirmed'}
                  </span></p>
                  <p><span>Seller</span><span data-confirmed={Boolean(data.fulfillment.agreement.sellerConfirmedAt)}>
                    {data.fulfillment.agreement.sellerConfirmedAt ? 'Confirmed' : 'Not confirmed'}
                  </span></p>
                </div>
                {(
                  buyer
                    ? data.fulfillment.agreement.buyerConfirmedAt
                    : data.fulfillment.agreement.sellerConfirmedAt
                ) ? (
                  <p role="status">
                    Agreement confirmed. Waiting for the{' '}
                    {buyer ? 'Seller' : 'Buyer'} to confirm.
                  </p>
                ) : (
                  <>
                    <ShiningButton
                      variant={order.listingProvenance?.channel === 'shop' ? 'green' : 'purple'}
                      widthMode="full"
                      showArrow={false}
                      disabled={blocked || refreshing}
                      loading={blocked || refreshing}
                      onClick={async () => {
                        try {
                          await act('confirm-agreement')
                        } catch (failure) {
                          setError(failure instanceof Error ? failure.message : 'Unable to confirm Agreement. Please try again.')
                        }
                      }}
                    >
                      Confirm Agreement
                    </ShiningButton>
                    {error && !blocked && (
                      <p role="alert">{error} If you are still unconfirmed, use Confirm Agreement to retry.</p>
                    )}
                  </>
                )}
              </>
            )}
          </>
        )}
        {stage === 'loading' && !flow.error && (
          <LoadingFields label="Loading authoritative transaction information" count={2} />
        )}
        {stage === 'cancellation' && (
          <p>
            {
              cancellationCopy[
                data?.fulfillment.cancellation?.state || 'payment_pending'
              ]
            }
          </p>
        )}
        {!readOnly &&
          ![
            'review',
            'completed',
            'cancelled',
            'expired',
            'loading',
            'cancellation',
            'exchange',
            'inspect',
          ].includes(stage) && (
            <section
              className={profile.panel}
              aria-label="Current-stage actions"
            >
              {stage === 'payment' && (
                <OrderCampusPayment
                  order={order}
                  role={role}
                  showDetails={false}
                  onRefresh={refresh}
                  onUpdated={onUpdated}
                />
              )}
              {stage === 'checkout' && data?.checkout && (
                <>
                  <p>
                    {buyer
                      ? 'Review your saved private delivery address and pay before the payment deadline. Select a Google address again only if you need to change it.'
                      : 'The Buyer must provide their address and complete payment. You can see only the agreed coarse area until Paid.'}
                  </p>
                  {buyer && !data.checkout.checkoutStartedAt && (
                    <StatefulButton
                      className={pageStyles.primaryAction}
                      disabled={blocked}
                      onClick={() => act('checkout')}
                    >
                      Start checkout
                    </StatefulButton>
                  )}
                  {buyer &&
                    data.checkout.checkoutStartedAt &&
                    !data.checkout.addressFrozen &&
                    terms.fulfillment === 'delivery' &&
                    terms.deliveryArea && (
                      <DeliveryAddressForm
                        disabled={blocked}
                        initial={data.checkout.address}
                        area={terms.deliveryArea}
                        onDirty={setAddressDirty}
                        onSave={(address, placeId) => act('address', { address, placeId })}
                      />
                    )}
                  {buyer &&
                    data.checkout.checkoutStartedAt &&
                    data.checkout.address &&
                    !addressDirty && (
                      <OrderCampusPayment
                        order={order}
                        role={role}
                        showDetails={false}
                        disabled={blocked}
                        onRefresh={refresh}
                        onUpdated={onUpdated}
                      />
                    )}
                </>
              )}
              {(stage === 'handoff' || externalMeetupHandoff) &&
                (order.paymentStatus === 'paid' || externalMeetup) &&
                (terms.fulfillment === 'on_campus' ||
                  (stage === 'handoff' &&
                    terms.deliveryMethod === 'seller_delivery' &&
                    data?.fulfillment.deliveryStartedAt)) && (
                  <>
                    {buyer ? (
                      <BuyerHandoffCredential
                        key={order.id}
                        orderId={order.id}
                        credential={data?.credential}
                      />
                    ) : (
                      <>
                        {data?.fulfillment.handoffReady ? (
                          <>
                            <HandoffVerification
                              disabled={blocked}
                              numericRetryAt={numericRetryAt}
                              onOpenScanner={() => setScannerOpen(true)}
                              onVerify={(code) =>
                                act('handoff', {
                                  channel: 'code',
                                  credential: code,
                                })
                              }
                            />
                            {scannerOpen && (
                              <HandoffScanner
                                key={order.id}
                                onClose={() => setScannerOpen(false)}
                                onVerify={(token) =>
                                  act('handoff', {
                                    channel: 'qr',
                                    credential: token,
                                  })
                                }
                              />
                            )}
                          </>
                        ) : (
                          <p>Waiting for authoritative handoff availability.</p>
                        )}
                      </>
                    )}
                  </>
                )}
              {stage === 'delivery' && order.paymentStatus === 'paid' && (
                <>
                  {buyer ? (
                    <p>
                      Payment is secured. Waiting for the Seller to start
                      delivery. Inspect the item on arrival before presenting
                      your handoff credential.
                    </p>
                  ) : (
                    <>
                      <p>
                        Payment is secured. Start delivery when you begin the
                        delivery effort.
                      </p>
                      <StatefulButton
                        className={pageStyles.primaryAction}
                        disabled={blocked}
                        onClick={() => act('start-delivery')}
                      >
                        Start delivery
                      </StatefulButton>
                    </>
                  )}
                </>
              )}
              {stage === 'shipment' && order.paymentStatus === 'paid' && (
                <>
                  {data?.courier?.state === 'not_shipped' &&
                    (!buyer ? (
                      <CourierShipmentForm
                        disabled={blocked}
                        onShip={(carrierLabel, trackingReference) =>
                          act('shipment', { carrierLabel, trackingReference })
                        }
                      />
                    ) : (
                      <p>Waiting for the Seller to ship.</p>
                    ))}
                  {data?.courier?.state === 'shipped' && (
                    <>
                      {buyer ? (
                        <StatefulButton
                          className={pageStyles.primaryAction}
                          disabled={blocked}
                          onClick={() => act('received')}
                        >
                          Confirm Received
                        </StatefulButton>
                      ) : (
                        <p>
                          Waiting for trusted delivery or Buyer confirmation of
                          receipt.
                        </p>
                      )}
                    </>
                  )}
                  {data?.courier?.state === 'delivered' && (
                    <p>
                      Courier delivery recorded. Refreshing Protection state.
                    </p>
                  )}
                </>
              )}
              {stage === 'protection' && data && (
                <>
                  {buyer && !data.fulfillment.protectionHold && (
                    <>
                      <label
                        className={`${workspace.field} ${pageStyles.protectionIssue}`}
                      >
                        Describe the issue
                        <GlideSelect
                          ariaLabel="Protection issue reason"
                          overlay={true}
                          placement="top-desktop"
                          size="lg"
                          disabled={blocked}
                          value={reason}
                          options={[
                            {
                              value: 'ITEM_NOT_RECEIVED',
                              label: 'Item not received',
                            },
                            { value: 'WRONG_ITEM', label: 'Wrong item' },
                            {
                              value: 'MATERIALLY_NOT_AS_DESCRIBED',
                              label: 'Materially not as described',
                            },
                            {
                              value: 'MISSING_AGREED_ITEM',
                              label: 'Missing agreed item',
                            },
                            {
                              value: 'QUALIFYING_HIDDEN_DEFECT',
                              label: 'Qualifying hidden defect',
                            },
                          ]}
                          onChange={setReason}
                        />
                      </label>
                      <StatefulButton
                        className={pageStyles.reportIssue}
                        disabled={blocked || !reason.trim()}
                        onClick={() => act('case', { reason: reason.trim() })}
                      >
                        Report an issue
                      </StatefulButton>
                    </>
                  )}
                </>
              )}
            </section>
          )}
        {!agreementCard && (flow.error || error || (!meetupInterac && blocked)) && (
          <section aria-label="Order refresh">
            {(flow.error || error) && <p role="alert">{flow.error || error}</p>}
            <span className={actionStyles.single}>
              <ShiningButton
                variant={order.listingProvenance?.channel === 'shop' ? 'green' : 'purple'}
                desktopAppearance={true}
                showArrow={stage !== 'loading'}
                loading={refreshing}
                disabled={busy.current || refreshing}
                onClick={async () => {
                  if (busy.current || refreshLock.current) return
                  refreshLock.current = true
                  setRefreshing(true)
                  try {
                    await refresh()
                  } catch {
                    setError('Unable to refresh. Retry refreshing the Order to recover.')
                  } finally {
                    refreshLock.current = false
                    setRefreshing(false)
                  }
                }}
              >
                {stage === 'loading' ? 'Retry loading' : 'Refresh Order'}
              </ShiningButton>
            </span>
          </section>
        )}
      </section>
    </>
  )
}
