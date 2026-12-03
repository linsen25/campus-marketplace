import { LoadingLine } from '@/components/ui/data-loading-skeletons'
import { AlertCircle, CheckCircle2, Clock3 } from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useState } from 'react'

import ShiningButton from '@/components/animata/button/shining-button'
import { useOrderFlow } from '@/hooks/use-order-flow'
import type { OrderFlowData } from '@/hooks/use-order-flow'
import {
  currentOrderStep,
  participantOrderStatus,
} from '@/lib/order-current-step'
import { orderNumber } from '@/lib/order-presentation'
import { openAgreementPrint, openCompletedOrderPrint } from '@/lib/order-agreement-print'
import type { OrderWorkspace } from '@/lib/order-workspaces'
import type { FormalOrder } from '@/types/order'

import { OrderCountdown } from './order-countdown'
import { OrderCurrentStep } from './order-current-step'
import styles from './order-detail-preview.module.css'
import { OrderFlowCancellation } from './order-flow-cancellation'
import { OrderProgress } from './order-progress'
import { OrderStageDetails } from './order-stage-details'
import { OrderExchangeVerification } from './order-exchange-verification'
import pageStyles from './order-stage-page.module.css'
import pdfStyles from './order-agreement-print.module.css'

type WorkspacePage = 'agreement' | 'exchange' | 'completed' | 'terminal'

/**
 * This aggregates presentation only. It never writes, infers, or advances an
 * Order: action components still re-read the authoritative flow projection.
 */
function workspacePage(
  order: FormalOrder,
  agreementComplete: boolean | undefined
): WorkspacePage {
  if (order.lifecycle === 'completed') return 'completed'
  if (order.lifecycle !== 'open') return 'terminal'
  return agreementComplete ? 'exchange' : 'agreement'
}

// eslint-disable-next-line complexity -- Existing authoritative stage/role branches plus the Agreement readiness label.
function V2OrderPresentation({
  order,
  role,
  mode,
  offset,
  onBack,
  onRefresh,
  onCancelled,
  onUpdated,
  canRate,
  onGoToReview,
  flow,
  example,
}: {
  order: FormalOrder
  role: 'buyer' | 'seller'
  mode: OrderWorkspace
  offset: number
  onBack: () => void
  onRefresh: () => Promise<void>
  onCancelled: (order: FormalOrder, serverTime: string) => void
  onUpdated?: (order: FormalOrder, serverTime: string) => void
  canRate?: boolean
  onGoToReview?: () => void | Promise<unknown>
  flow: ReturnType<typeof useOrderFlow>
  example?: { actionLabel: string; onAdvance: () => void; statusNote: string }
}) {
  const reducedMotion = useReducedMotion()
  const flowUnavailable = order.lifecycle === 'open' && Boolean(flow.error)
  const authoritativePage = workspacePage(
    order,
    flow.data?.fulfillment.agreement?.complete
  )
  const [viewedAgreement, setViewedAgreement] = useState(false)
  const [navigating, setNavigating] = useState(false)
  useEffect(() => {
    if (authoritativePage !== 'exchange') setViewedAgreement(false)
  }, [authoritativePage])
  const page =
    authoritativePage === 'exchange' && viewedAgreement
      ? 'agreement'
      : authoritativePage
  // The page is a local view choice; actions always follow the server-derived stage.
  const displayedStage = viewedAgreement
    ? 'review'
    : currentOrderStep(order, flow.data)
  const readOnly = order.lifecycle !== 'open' || viewedAgreement
  const status = {
    open: 'In progress',
    cancelled: 'Order cancelled',
    expired: 'Order expired',
    completed: 'Completed',
  }[order.lifecycle]
  const terms = order.v2!.terms
  const agreement = flow.data?.fulfillment.agreement
  const exchange = flow.data?.fulfillment.externalExchange
  const interac = flow.data?.interac
  const cancellation = flow.data?.fulfillment.cancellation
  const buyer = role === 'buyer'
  const buyerParticipantStatus = participantOrderStatus(
    order,
    flow.data,
    'buyer'
  )
  const sellerParticipantStatus = participantOrderStatus(
    order,
    flow.data,
    'seller'
  )
  const ownAgreementAt = buyer
    ? agreement?.buyerConfirmedAt
    : agreement?.sellerConfirmedAt
  const otherAgreementAt = buyer
    ? agreement?.sellerConfirmedAt
    : agreement?.buyerConfirmedAt
  const viewingAgreement = page === 'agreement'
  const sellerConfirmed = Boolean(agreement?.sellerConfirmedAt)
  const buyerConfirmed = Boolean(agreement?.buyerConfirmedAt)
  const statusPresentation = (label: string, confirmed: boolean | null) => {
    if (flowUnavailable) return { tone: 'pending', Icon: AlertCircle, label: 'Status unavailable' }
    const normalized = label.toLowerCase()
    const positive = confirmed === true || /confirmed|complete|received|verified/.test(normalized)
    const danger = /failed|disputed|declined|cancelled|expired|rejected/.test(normalized)
    return {
      tone: danger ? 'danger' : positive ? 'confirmed' : 'pending',
      Icon: danger ? AlertCircle : positive ? CheckCircle2 : Clock3,
      label: confirmed === null ? label : confirmed ? 'Confirmed' : 'Pending',
    }
  }
  const confirmedAtLabel = (iso: string) =>
    `Confirmed at ${new Date(iso).toLocaleString('en-CA', {
      timeZone: 'America/Toronto',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    })}`
  const pendingReservationExpiry = page === 'agreement' && order.lifecycle === 'open'
    ? order.reservationExpiresAt
    : null
  const sellerVisual = statusPresentation(
    sellerParticipantStatus.label,
    viewingAgreement ? sellerConfirmed : null
  )
  const buyerVisual = statusPresentation(
    buyerParticipantStatus.label,
    viewingAgreement ? buyerConfirmed : null
  )
  let statusTitle = status
  let statusDescription = ''
  if (order.lifecycle === 'cancelled')
    statusDescription =
      'This Order was cancelled. No normal transaction action remains.'
  else if (order.lifecycle === 'expired')
    statusDescription =
      'This Order expired. No normal transaction action remains.'
  else if (order.lifecycle === 'completed')
    statusDescription = 'The transaction has been completed.'
  else if (cancellation?.state) {
    statusTitle =
      cancellation.state === 'disputed'
        ? 'Cancellation disputed'
        : 'Cancellation pending'
    statusDescription =
      cancellation.state === 'awaiting_seller'
        ? 'Waiting for the Seller response. Fulfillment is paused.'
        : 'Cancellation settlement is being handled by the authoritative Order flow.'
  } else if (!agreement?.complete) {
    statusTitle = ownAgreementAt
      ? `Waiting for ${buyer ? 'Seller' : 'Buyer'} Agreement confirmation`
      : otherAgreementAt
      ? 'Your Agreement confirmation is required'
      : 'Agreement confirmation is required'
    statusDescription = ownAgreementAt
      ? `You confirmed the Agreement. Waiting for the ${
          buyer ? 'Seller' : 'Buyer'
        }.`
      : 'Review the frozen Agreement before confirming.'
  } else if (terms.paymentMode === 'external') {
    if (terms.paymentMethod === 'interac_etransfer' && interac) {
      statusTitle =
        interac.status === 'pending'
          ? buyer
            ? 'Your Interac payment report is required'
            : 'Waiting for Buyer payment report'
          : interac.status === 'payment_reported'
          ? buyer
            ? 'Waiting for Seller receipt confirmation'
            : 'Confirm Interac receipt'
          : 'Interac receipt confirmed'
      statusDescription =
        interac.status === 'receipt_confirmed'
          ? 'Both participant attestations are recorded. UU has not independently verified the transfer.'
          : 'Interac payment remains an external participant attestation.'
    } else {
      statusTitle =
        exchange?.status === 'disputed'
          ? 'External exchange disputed'
          : exchange?.status === 'confirmed'
          ? 'External exchange confirmed'
          : 'External exchange pending'
      statusDescription =
        exchange?.status === 'confirmed'
          ? 'Both parties recorded the external exchange. UU did not process the payment.'
          : 'External payment and exchange confirmations remain participant-controlled.'
    }
  } else if (order.paymentStatus === 'failed') {
    statusTitle = buyer
      ? 'Payment failed — retry eligible'
      : 'Waiting for Buyer payment'
    statusDescription =
      'Payment status is supplied by the authoritative payment flow.'
  } else if (order.paymentStatus === 'processing') {
    statusTitle = 'Payment processing'
    statusDescription =
      'Wait for the payment provider and Order projection to update.'
  } else if (order.paymentStatus !== 'paid') {
    statusTitle = buyer
      ? 'Your payment is required'
      : 'Waiting for Buyer payment'
    statusDescription =
      'Payment must be confirmed before protected fulfillment can continue.'
  } else if (flow.data?.fulfillment.protectionStartedAt) {
    statusTitle = 'Protection active'
    statusDescription =
      'Completion follows the authoritative Protection and Case state.'
  } else if (flow.data?.fulfillment.handoffConfirmedAt) {
    statusTitle = 'Handoff confirmed'
    statusDescription =
      'The Order is progressing through the authoritative protection flow.'
  } else if (flow.data?.courier?.shippedAt) {
    statusTitle = buyer ? 'Waiting for delivery / receipt' : 'Shipment recorded'
    statusDescription =
      'Receipt and Protection remain controlled by the Order flow.'
  } else if (flow.data?.fulfillment.deliveryStartedAt) {
    statusTitle = buyer ? 'Waiting for Seller delivery' : 'Delivery in progress'
    statusDescription =
      'Handoff becomes available only when the server permits it.'
  } else {
    statusTitle = buyer ? 'Waiting for fulfillment' : 'Prepare fulfillment'
    statusDescription =
      'Payment is confirmed; follow the authorized fulfillment step.'
  }
  if (page === 'exchange' && terms.fulfillment === 'on_campus' && terms.paymentMode === 'external' && !cancellation?.state && order.lifecycle === 'open') {
    statusTitle = 'Waiting for exchange verification'
    statusDescription = 'Meet at the agreed location, inspect the item, complete payment, then verify the exchange.'
  }
  if (viewingAgreement && order.lifecycle === 'open') {
    statusTitle = sellerConfirmed && buyerConfirmed
      ? 'Agreement confirmed'
      : sellerConfirmed
      ? 'Waiting for buyer confirmation'
      : buyerConfirmed
      ? 'Waiting for seller confirmation'
      : 'Waiting for confirmations'
    statusDescription = sellerConfirmed && buyerConfirmed
      ? 'Both participants have accepted the agreed price, payment method and fulfillment terms. These terms are now recorded; continue to Exchange when ready.'
      : sellerConfirmed
      ? 'The Seller has confirmed. The Buyer still needs to review and confirm the terms.'
      : buyerConfirmed
      ? 'The Buyer has confirmed. The Seller still needs to review and confirm the terms.'
      : 'Both participants need to review and confirm the terms.'
  }
  if (flowUnavailable) {
    statusTitle = 'Order state unavailable'
    statusDescription = 'The Order is recorded, but its current transaction state could not be loaded.'
  }
  const confirmed = [...(order.meetup?.revisions || [])]
    .reverse()
    .find((r) => r.status === 'confirmed')
  const currentTerms =
    terms.fulfillment === 'on_campus' && confirmed
      ? {
          ...terms,
          meetupLocation: confirmed.location,
          scheduledAt: confirmed.scheduledAt,
        }
      : terms
  const agreementCompletedAt =
    agreement?.complete &&
    agreement.buyerConfirmedAt &&
    agreement.sellerConfirmedAt
      ? [agreement.buyerConfirmedAt, agreement.sellerConfirmedAt]
          .sort((left, right) => Date.parse(left) - Date.parse(right))
          .at(-1)
      : null
  const historyAt = (kind: NonNullable<FormalOrder['history']>[number]['kind']) =>
    order.history?.find((event) => event.kind === kind)?.occurredAt
  const completedAt = historyAt('order_completed') ?? null
  const handoffAt = historyAt('handoff_confirmed') ?? flow.data?.fulfillment.handoffConfirmedAt
  const exchangeOrPaymentAt =
    terms.paymentMode === 'external'
      ? (handoffAt ?? historyAt('external_exchange_completed')) || (exchange?.status === 'confirmed' &&
        exchange.buyerConfirmedAt &&
        exchange.sellerConfirmedAt
        ? [exchange.buyerConfirmedAt, exchange.sellerConfirmedAt]
            .sort((left, right) => Date.parse(left) - Date.parse(right))
            .at(-1)
        : null)
      : handoffAt || flow.data?.fulfillment.protectionCompletedAt || null
  const exchangeOrPaymentComplete =
    terms.paymentMode === 'external'
      ? exchange?.status === 'confirmed'
      : Boolean(flow.data?.fulfillment.protectionCompletedAt)
  const progress = {
    steps: ['Agreement', 'Exchange', 'Completed'],
    current:
      order.lifecycle === 'open'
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
  const backToWorkspace = () => {
    if (navigating) return
    setNavigating(true)
    if (example) {
      setNavigating(false)
      onBack()
    } else if (page === 'exchange') {
      setViewedAgreement(true)
      setNavigating(false)
    } else {
      onBack()
    }
  }
  const advanceFromAgreement = () => {
    if (navigating) return
    setNavigating(true)
    setViewedAgreement(false)
    setNavigating(false)
  }
  const backLabel =
    page === 'completed'
      ? 'Done'
      : page === 'terminal'
      ? 'Back to History'
      : page === 'exchange'
      ? 'Back'
      : 'Exit'
  const orderChannel = order.listingProvenance?.channel === 'shop' ? 'shop' : 'resale'
  const orderType = orderChannel === 'shop' ? 'Shop' : 'Resale'
  const pageTitle =
    page === 'completed'
      ? `${orderType} Order Completed`
      : page === 'terminal'
      ? `${orderType} Order Details`
      : page === 'exchange' && terms.paymentMode === 'external'
      ? `${orderType} Exchange`
      : page === 'exchange'
      ? `${orderType} Payment & Exchange`
      : `${orderType} Order Agreement`
  const agreementWaiting = !sellerConfirmed && !buyerConfirmed
    ? 'Waiting for both parties'
    : !sellerConfirmed
    ? 'Waiting for Seller'
    : !buyerConfirmed
    ? 'Waiting for Buyer'
    : null
  const footerWaiting = flowUnavailable ? null : page === 'agreement' && !viewedAgreement && agreementWaiting
    ? agreementWaiting
    : page === 'exchange' && terms.paymentMode === 'external'
    ? 'Awaiting exchange verification'
    : null
  const createdAt = Number.isNaN(Date.parse(order.createdAt))
    ? null
    : new Date(order.createdAt).toLocaleDateString('en-CA', {
        timeZone: 'America/Toronto',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
  const participantNode = (
    <section
              className={pageStyles.participantStatus}
              aria-label="Participant status"
            >
              <section>
                <h5>Seller</h5>
                <p className={pageStyles.participantTone} data-tone={sellerVisual.tone}>
                  <sellerVisual.Icon size={15} aria-hidden="true" />
                  {sellerVisual.label}
                </p>
                {flowUnavailable ? null : page === 'agreement' ? (
                  agreement?.sellerConfirmedAt ? (
                    <time dateTime={agreement.sellerConfirmedAt}>
                      {confirmedAtLabel(agreement.sellerConfirmedAt)}
                    </time>
                  ) : pendingReservationExpiry &&
                    Number.isFinite(Date.parse(pendingReservationExpiry)) ? (
                    <div className={pageStyles.participantTime}>
                      <OrderCountdown
                        expiresAt={Date.parse(pendingReservationExpiry)}
                        serverOffsetMs={offset}
                        suffix="until reservation expiry"
                      />
                    </div>
                  ) : (
                    <span className={pageStyles.participantTime}>Waiting for confirmation</span>
                  )
                ) : (
                  sellerParticipantStatus.occurredAt ? (
                    <time dateTime={sellerParticipantStatus.occurredAt}>
                      {new Date(sellerParticipantStatus.occurredAt).toLocaleString()}
                    </time>
                  ) : page === 'exchange' ? (
                    <span className={pageStyles.participantTime}>Waiting for exchange verification</span>
                  ) : null
                )}
              </section>
              <section>
                <h5>Buyer</h5>
                <p className={pageStyles.participantTone} data-tone={buyerVisual.tone}>
                  <buyerVisual.Icon size={15} aria-hidden="true" />
                  {buyerVisual.label}
                </p>
                {flowUnavailable ? null : page === 'agreement' ? (
                  agreement?.buyerConfirmedAt ? (
                    <time dateTime={agreement.buyerConfirmedAt}>
                      {confirmedAtLabel(agreement.buyerConfirmedAt)}
                    </time>
                  ) : pendingReservationExpiry &&
                    Number.isFinite(Date.parse(pendingReservationExpiry)) ? (
                    <div className={pageStyles.participantTime}>
                      <OrderCountdown
                        expiresAt={Date.parse(pendingReservationExpiry)}
                        serverOffsetMs={offset}
                        suffix="until reservation expiry"
                      />
                    </div>
                  ) : (
                    <span className={pageStyles.participantTime}>Waiting for confirmation</span>
                  )
                ) : (
                  buyerParticipantStatus.occurredAt ? (
                    <time dateTime={buyerParticipantStatus.occurredAt}>
                      {new Date(buyerParticipantStatus.occurredAt).toLocaleString()}
                    </time>
                  ) : page === 'exchange' ? (
                    <span className={pageStyles.participantTime}>Awaiting in-person handoff</span>
                  ) : null
                )}
              </section>
            </section>
  )
  const recordedDate = (value?: string | null) =>
    value && Number.isFinite(Date.parse(value))
      ? new Date(value).toLocaleString('en-CA', { timeZone: 'America/Toronto' }) + ' (Toronto)'
      : 'Not recorded'
  const transactionMetaRows: Array<[string, string]> = [
    ['Order ID', order.id],
    ['Buyer', order.snapshot.buyer],
    ['Seller', order.snapshot.seller],
  ]
  // UU PATCH START: completed timeline v1
  const completedTimelineRows: Array<{ label: string; at: string | null }> = [
    { label: 'Order created', at: order.createdAt },
    { label: 'Offer accepted', at: order.acceptedAt ?? historyAt('order_accepted') ?? null },
    { label: 'Buyer confirmed Agreement', at: agreement?.buyerConfirmedAt ?? null },
    { label: 'Seller confirmed Agreement', at: agreement?.sellerConfirmedAt ?? null },
    ...(terms.paymentMode === 'external' && terms.paymentMethod === 'interac_etransfer'
      ? [
          { label: 'Buyer reported e-Transfer', at: historyAt('interac_buyer_reported') ?? null },
          { label: 'Seller confirmed receipt', at: historyAt('interac_seller_confirmed') ?? null },
        ]
      : terms.paymentMode !== 'external'
      ? [{ label: 'Payment recorded', at: order.paymentPaidAt ?? null }]
      : []),
    ...(currentTerms.fulfillment === 'delivery' && currentTerms.deliveryMethod === 'courier'
      ? [
          { label: 'Courier shipped', at: historyAt('courier_shipped') ?? null },
          { label: 'Courier delivered', at: historyAt('courier_delivered') ?? null },
        ]
      : []),
    { label: 'Handoff confirmed', at: handoffAt ?? null },
    ...(terms.paymentMode !== 'external'
      ? [{ label: 'Protection completed', at: flow.data?.fulfillment.protectionCompletedAt ?? historyAt('protection_completed') ?? null }]
      : []),
    { label: 'Order completed at', at: completedAt ?? null },
  ]
  const visibleCompletedTimelineRows = completedTimelineRows.filter(
    (item): item is { label: string; at: string } =>
      typeof item.at === 'string' && Number.isFinite(Date.parse(item.at))
  ).sort((left, right) => Date.parse(left.at) - Date.parse(right.at))
  const unrecordedTimelineRows = completedTimelineRows.filter(
    (item) => typeof item.at !== 'string' || !Number.isFinite(Date.parse(item.at))
  )
  const transactionRows: Array<[string, string]> = [
    ...transactionMetaRows,
    ...completedTimelineRows.map(({ label, at }) => [label, recordedDate(at)] as [string, string]),
  ]
  // UU PATCH END: completed timeline v1
  const printCompleted = () => {
    if (!openCompletedOrderPrint({ order, terms: currentTerms, role, transactionRows }))
      window.alert('Unable to open the completed order print sheet. Allow pop-ups and retry.')
  }
  const orderInformationNode = (
    <section
              className={pageStyles.orderInformation}
              aria-label="Order Information"
            >
              <div className={pdfStyles.summaryHeading}>
            <h4>{page === 'agreement' ? 'Order Summary' : 'Order Information'}</h4>
            {!example && page === 'completed' && (
              <span className={pdfStyles.pdfAction}><ShiningButton variant={orderChannel === 'shop' ? 'green' : 'purple'} showArrow={false} desktopAppearance={true} onClick={printCompleted}>Print / Save PDF</ShiningButton></span>
            )}
            {!example && page === 'agreement' && agreement?.complete &&
              agreement.sellerConfirmedAt && agreement.buyerConfirmedAt && order.economics && (
                <span className={pdfStyles.pdfAction}><ShiningButton
                  variant={orderChannel === 'shop' ? 'green' : 'purple'}
                  showArrow={false}
                  onClick={() => {
                    if (!openAgreementPrint({
                      order,
                      terms,
                      sellerConfirmedAt: agreement.sellerConfirmedAt!,
                      buyerConfirmedAt: agreement.buyerConfirmedAt!,
                    })) window.alert('Unable to open the print sheet. Allow pop-ups and retry.')
                  }}
                >
                  Print / Save PDF
                </ShiningButton></span>
              )}
          </div>
              {page === 'completed' ? (
                <div className={pageStyles.completedColumns}>
                  <div className={pageStyles.completedInfoColumn}>
                    <OrderStageDetails order={order} role={role} terms={currentTerms} flow={flow} page="review" offset={offset} status={status} />
                    <section className={pageStyles.details} aria-label="Transaction details">
                      <h4>Transaction Details</h4>
                      <dl className={styles.amounts}>
                        {transactionMetaRows.map(([label, value]) => (
                          <div key={label} className={pageStyles.completedDetailRow}><dt>{label}</dt><dd>{value}</dd></div>
                        ))}
                      </dl>
                    </section>
                  </div>
                  <section className={pageStyles.completedTimeline} aria-label="Transaction timeline">
                    <h4>Transaction Timeline</h4>
                    {visibleCompletedTimelineRows.length ? (
                      <ol className={pageStyles.completedTimelineList}>
                        {visibleCompletedTimelineRows.map(({ label, at }) => (
                          <li key={label} className={pageStyles.completedTimelineItem}>
                            <span className={pageStyles.completedTimelineMarker} aria-hidden="true" />
                            <div className={pageStyles.completedTimelineContent}>
                              <p className={pageStyles.completedTimelineLabel}>{label}</p>
                              <time className={pageStyles.completedTimelineTime} dateTime={at}>
                                {recordedDate(at)}
                              </time>
                            </div>
                          </li>
                        ))}
                      </ol>
                    ) : (
                      <p className={pageStyles.completedTimelineEmpty}>No recorded timeline events.</p>
                    )}
                    {unrecordedTimelineRows.length > 0 && (
                      <ul className={pageStyles.completedTimelineMissing} aria-label="Events without recorded timestamps">
                        {unrecordedTimelineRows.map(({ label }) => (
                          <li key={label}>{label} · Not recorded</li>
                        ))}
                      </ul>
                    )}
                    {terms.paymentMode === 'external' && (
                      <p className={pageStyles.completedTimelineNote}>External payment · No UU payment protection</p>
                    )}
                  </section>
                </div>
              ) : page === 'exchange' && terms.paymentMode === 'external' ? (
                <OrderStageDetails
                  order={order}
                  role={role}
                  terms={currentTerms}
                  flow={flow}
                  page="review"
                  offset={offset}
                  status={status}
                />
              ) : page === 'exchange' ? (
                <div className={pageStyles.exchangeInformation}>
                  <OrderStageDetails
                    order={order}
                    role={role}
                    terms={currentTerms}
                    flow={flow}
                    page="payment"
                    offset={offset}
                    status={status}
                  />
                  <OrderStageDetails
                    order={order}
                    role={role}
                    terms={currentTerms}
                    flow={flow}
                    page="fulfillment"
                    offset={offset}
                    status={status}
                  />
                </div>
              ) : (
                <OrderStageDetails
                  order={order}
                  role={role}
                  terms={page === 'agreement' ? terms : currentTerms}
                  flow={flow}
                  page={
                    page === 'agreement'
                      ? 'review'
                      : order.lifecycle === 'completed'
                      ? 'completed'
                      : 'closed'
                  }
                  offset={offset}
                  status={status}
                />
              )}
            </section>
  )
  const interacAwaitingReceipt = terms.paymentMode === 'external' && terms.paymentMethod === 'interac_etransfer' && terms.fulfillment === 'on_campus' && interac?.status !== 'receipt_confirmed'
  const exchangeMeetupNode = (
    <section className={pageStyles.exchangeMeetup} aria-label="Meetup and payment guidance">
                  <h4>Meetup &amp; Payment</h4>
                  <p><strong>Meeting:</strong> {currentTerms.fulfillment === 'on_campus' ? currentTerms.meetupLocation : 'Not applicable'}</p>
                  <p><strong>Payment:</strong> {terms.paymentMethod === 'interac_etransfer' ? 'Interac e-Transfer' : 'Cash on meetup'}</p>
                  {buyer && !interacAwaitingReceipt && terms.paymentMethod === 'interac_etransfer' && flow.data?.interacReceivingEmail && (
                    <p><strong>Seller receiving email:</strong> {flow.data.interacReceivingEmail}</p>
                  )}
                  <p className={pageStyles.exchangeSafety}>
                    Inspect the item and confirm payment in person before exchange verification.
                    Cash and e-Transfer payments outside UU are not protected by UU.
                  </p>
                </section>
  )
  return (
    <section
      className={`${styles.detail} ${pageStyles.detail} ${
        order.lifecycle !== 'open' ? styles.history : ''
      }`}
      aria-label="Order Detail"
      data-formal-order={order.id}
      data-order-protocol="2"
      data-order-role={role}
      data-order-page={page}
      data-order-channel={orderChannel}
      data-order-workspace={mode}
      data-order-example={example ? true : undefined}
    >
      <header className={pageStyles.header}>
        <div className={pageStyles.headerCopy}>
          <p className={styles.eyebrow}>{example ? 'EXAMPLE ORDER · LOCAL DEMO' : `ORDER #${orderNumber(order.id)}`}</p>
          <h3>{pageTitle}</h3>
          <p className={pageStyles.headerMeta}>
            {createdAt ? `Created ${createdAt}` : 'Created date unavailable'}
            {' · '}
            {orderType}
          </p>
        </div>
        <span
          className={`${pageStyles.statusBadge} ${
            order.lifecycle === 'open'
              ? pageStyles.statusOpen
              : pageStyles.statusTerminal
          }`}
        >
          {status}
        </span>
      </header>
      <OrderProgress
        {...progress}
        viewedStep={page === 'agreement' ? 0 : page === 'exchange' ? 1 : page === 'completed' ? 2 : undefined}
        embedded={true}
        terminalLabel={status}
        dates={[agreementCompletedAt, exchangeOrPaymentAt, completedAt]}
      />
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={page}
          className={pageStyles.stageContent}
          initial={{ opacity: 0, x: page === 'exchange' ? 52 : -52 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: page === 'exchange' ? 52 : -52 }}
          transition={reducedMotion ? { duration: 0 } : { duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
        >
        <section className={pageStyles.statusPanel} aria-label="Order status"
          data-agreement-waiting={page === 'agreement' && order.lifecycle === 'open' && Boolean(agreement) && !agreement?.complete && !flowUnavailable && !cancellation?.state ? true : undefined}
          data-channel-guidance={page === 'completed' && order.lifecycle === 'completed' ? true : page === 'exchange' && order.lifecycle === 'open' && agreement?.complete && !flowUnavailable && !cancellation?.state && order.paymentStatus !== 'failed' && exchange?.status !== 'disputed' ? true : undefined}
        >
          <h4>{page === 'completed' ? <CheckCircle2 size={17} aria-hidden="true" /> : <Clock3 size={17} aria-hidden="true" />}{order.lifecycle === 'open' && !flow.data && !flow.error ? <LoadingLine label="Loading order status" width="12rem" /> : page === 'completed' ? 'Order completed successfully' : statusTitle}</h4>
          <p>{order.lifecycle === 'open' && !flow.data && !flow.error ? <LoadingLine label="Loading order state" width="100%" /> : example ? example.statusNote : statusDescription}</p>
        </section>
        {page === 'completed' ? orderInformationNode : example ? (
          <>
            {participantNode}
            {orderInformationNode}
          </>
        ) : page === 'exchange' && terms.paymentMode === 'external' && terms.fulfillment === 'on_campus' ? (
          <div className={pageStyles.exchangeColumns} data-interac-awaiting-receipt={interacAwaitingReceipt || undefined}>
            <div className={pageStyles.exchangePrimary}>
              {participantNode}
              <OrderExchangeVerification
                order={order}
                role={role}
                flow={flow}
                onRefresh={onRefresh}
                onUpdated={onUpdated || (() => {})}
              />
            </div>
            <div className={pageStyles.exchangeSecondary}>
              {orderInformationNode}
              {exchangeMeetupNode}
            </div>
          </div>
        ) : (
          <>
            {participantNode}
            {orderInformationNode}
            <OrderCurrentStep
                        order={order}
                        role={role}
                        flow={flow}
                        stage={displayedStage}
                        readOnly={readOnly}
                        onRefresh={onRefresh}
                        onUpdated={onUpdated || (() => {})}
                      />
          </>
        )}
        {!example && order.lifecycle === 'open' && (
          <OrderFlowCancellation
            order={order}
            role={role}
            flow={flow}
            onUpdated={onUpdated || (() => {})}
            onRefresh={onRefresh}
            onCancelled={onCancelled}
          />
        )}
        </motion.div>
      </AnimatePresence>
      <footer className={pageStyles.workspaceFooter} style={page === 'completed' && !(role === 'buyer' && canRate && onGoToReview) ? { justifyContent: 'flex-end' } : undefined}>
        <div className={page === 'completed' && !(role === 'buyer' && canRate && onGoToReview) ? pageStyles.footerRight : pageStyles.footerLeft}>
          <ShiningButton
            variant={orderChannel === 'shop' ? 'green' : 'purple'}
            showArrow={false}
            desktopAppearance={true}
            loading={navigating}
            disabled={navigating}
            onClick={backToWorkspace}
          >
            {backLabel}
          </ShiningButton>
        </div>
        <div className={pageStyles.footerRight} style={page === 'completed' && !(role === 'buyer' && canRate && onGoToReview) ? { display: 'none' } : undefined}>
          {example && page !== 'completed' ? (
            <ShiningButton variant={orderChannel === 'shop' ? 'green' : 'purple'} desktopAppearance showArrow={false} onClick={example.onAdvance}>{example.actionLabel}</ShiningButton>
          ) : page === 'completed' && role === 'buyer' && canRate && onGoToReview ? (
            <ShiningButton variant={orderChannel === 'shop' ? 'green' : 'purple'} desktopAppearance showArrow={false} loading={navigating} disabled={navigating}
              onClick={async () => {
                if (navigating) return
                setNavigating(true)
                try { await onGoToReview() } finally { setNavigating(false) }
              }}>
              Go to Review
            </ShiningButton>
          ) : page === 'agreement' && viewedAgreement && agreement?.complete ? (
            <ShiningButton
              variant={orderChannel === 'shop' ? 'green' : 'purple'}
              showArrow={false}
              desktopAppearance={true}
              loading={navigating}
              disabled={navigating}
              onClick={advanceFromAgreement}
            >
              Next
            </ShiningButton>
          ) : footerWaiting ? (
            <span className={pageStyles.footerWaiting} role="status">
              <Clock3 size={15} aria-hidden="true" />
              {footerWaiting}
            </span>
          ) : null}
        </div>
      </footer>
    </section>
  )
}
type LiveOrderProps = Omit<Parameters<typeof V2OrderPresentation>[0], 'flow' | 'example'>

function LiveV2OrderPresentation(props: LiveOrderProps) {
  const flow = useOrderFlow(props.order, props.role)
  return <V2OrderPresentation {...props} flow={flow} />
}

export function FormalV2OrderDetail(props: LiveOrderProps) {
  if (!props.order.v2)
    return <p role="alert">Order snapshot unavailable. Retry refresh.</p>
  return <LiveV2OrderPresentation key={`${props.order.id}:${props.role}`} {...props} />
}

/** Public illustrative renderer: never mounts the real Order hook, payment,
 *  credential, cancellation, print or current-stage mutation components. */
export function WelcomeOrderExample({ order, data, onBack, onAdvance, actionLabel, statusNote, onGoToReview }: {
  order: FormalOrder
  data: OrderFlowData
  onBack: () => void
  onAdvance: () => void
  actionLabel: string
  statusNote: string
  onGoToReview: () => void
}) {
  if (!order.v2 || !order.id.startsWith('welcome-demo-') || data.fulfillment.orderId !== order.id)
    return <p role="alert">Example order unavailable.</p>
  return <V2OrderPresentation key={order.id} order={order} role="buyer" mode="purchases" offset={0}
    onBack={onBack} onRefresh={async () => undefined} onCancelled={() => undefined}
    canRate={true} onGoToReview={onGoToReview}
    flow={{ data, error: '', refresh: async () => undefined }} example={{ actionLabel, onAdvance, statusNote }} />
}
