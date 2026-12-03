import { displayDeliveryDate } from '@/lib/offer-delivery-dates'
import { ArrowLeft, Check, Copy, Star } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import ShiningButton from '@/components/animata/button/shining-button'
import { Skeleton } from '@/components/ui/skeleton'
import { ListingMedia } from '@/components/listings/listing-media'
import { offerAmount } from '@/lib/offer-amount'
import { getOrderReviews } from '@/lib/reviews-api'
import {
  orderHistoryOutcome,
  orderHistoryPaymentPresentation,
} from '@/lib/order-history-presentation'
import { openCompletedOrderPrint } from '@/lib/order-agreement-print'
import { orderNumber } from '@/lib/order-presentation'
import type { OrderWorkspace } from '@/lib/order-workspaces'
import type { FormalOrder, OrderHistoryEvent } from '@/types/order'
import type {
  ReviewEligibility,
  ReviewSubjectType,
  SavedReview,
} from '@/types/review'

import styles from './order-history-detail.module.css'
import detailStyles from './order-detail-preview.module.css'
import { OrderListingProvenance } from './order-listing-provenance'
import profile from './profile.module.css'
import { ReviewComposer, ReviewViewer } from './review-composer'
import { OrderProgress } from './order-progress'
import pageStyles from './order-stage-page.module.css'

export type ReviewState =
  | ({ unavailable: true } & Partial<
      Record<ReviewSubjectType, ReviewEligibility>
    >)
  | Partial<Record<ReviewSubjectType, ReviewEligibility>>

function ReviewActions({
  order,
  userId,
  state,
  onRefresh,
  autoRate,
  onRateOpened,
}: {
  order: FormalOrder
  userId: string
  state: ReviewState | undefined
  onRefresh: () => void
  autoRate?: boolean
  onRateOpened?: () => void
}) {
  const [open, setOpen] = useState(false)
  const [shopLogo, setShopLogo] = useState<string | undefined>()
  const consumed = useRef(false)
  const subjects: Array<{ subjectType: ReviewSubjectType; title: string }> =
    order.listingProvenance?.channel === 'shop'
      ? [
          { subjectType: 'shop', title: 'Rate the Shop' },
          { subjectType: 'shop_product', title: 'Rate the Product' },
        ]
      : [
          { subjectType: 'resale_seller', title: 'Rate the Seller' },
          { subjectType: 'resale_product', title: 'Rate the Product' },
        ]
  const [confirmed, setConfirmed] = useState<{
    orderId: string
    subjects: ReviewSubjectType[]
  } | null>(null)
  const [saved, setSaved] = useState<{
    orderId: string
    reviews: SavedReview[]
  } | null>(null)
  const [loadingReviews, setLoadingReviews] = useState(false)
  const [viewingReviews, setViewingReviews] = useState(false)
  const canReview =
    order.buyerId === userId &&
    order.lifecycle === 'completed' &&
    order.paymentStatus !== 'refunded'
  const isReviewed = (subject: ReviewSubjectType) =>
    Boolean(
      state?.[subject]?.alreadyReviewed ||
        (confirmed?.orderId === order.id &&
          confirmed.subjects.includes(subject))
    )
  const reviewed = subjects.every((item) => isReviewed(item.subjectType))
  const hasReviewed = subjects.some((item) => isReviewed(item.subjectType))
  const eligibleForOpen =
    canReview &&
    !reviewed &&
    !(state && 'unavailable' in state && state.unavailable) &&
    subjects.every((item) => isReviewed(item.subjectType) || state?.[item.subjectType]?.eligible) &&
    subjects.some(
      (item) =>
        state?.[item.subjectType]?.eligible && !isReviewed(item.subjectType)
    )
  useEffect(() => {
    if (!canReview || !hasReviewed) return
    let active = true
    setSaved(null)
    setLoadingReviews(true)
    void getOrderReviews(order.id)
      .then((reviews) => {
        if (active) setSaved({ orderId: order.id, reviews })
      })
      .catch(() => {
        /* Completion is confirmed independently; retain the Review action. */
      })
      .finally(() => {
        if (active) setLoadingReviews(false)
      })
    return () => {
      active = false
    }
  }, [canReview, hasReviewed, reviewed, order.id])
  useEffect(() => {
    if (!autoRate) consumed.current = false
    else if (eligibleForOpen && !consumed.current) {
      consumed.current = true
      setOpen(true)
      onRateOpened?.()
    }
  }, [autoRate, eligibleForOpen, onRateOpened])
  useEffect(() => {
    if (!open || order.listingProvenance?.channel !== 'shop' || !order.sellerId)
      return
    const controller = new AbortController()
    setShopLogo(undefined)
    void fetch(
      `/api/reviews/seller-avatar?id=${encodeURIComponent(
        order.sellerId
      )}&kind=shop`,
      { signal: controller.signal, cache: 'no-store' }
    )
      .then(async (response) => {
        if (!response.ok) return
        const result: { sellerId: string; shopLogoUrl?: string | null } =
          await response.json()
        if (
          !controller.signal.aborted &&
          result.sellerId === order.sellerId &&
          typeof result.shopLogoUrl === 'string'
        )
          setShopLogo(result.shopLogoUrl)
      })
      .catch(() => {
        /* A closed or unavailable Shop retains the neutral initials fallback. */
      })
    return () => controller.abort()
  }, [open, order.sellerId, order.listingProvenance?.channel])
  if (!canReview) return null
  if (
    !open &&
    !reviewed &&
    state &&
    'unavailable' in state &&
    state.unavailable
  )
    return (
      <p className={styles.muted}>Review service is temporarily unavailable.</p>
    )
  const eligible = eligibleForOpen
  const ratings =
    saved?.orderId === order.id
      ? subjects.map(
          (item) =>
            saved.reviews.find(
              (review) => review.subjectType === item.subjectType
            )?.ratingUnits
        )
      : []
  const negative = ratings.some(
    (rating) => typeof rating === 'number' && rating <= 6
  )
  const positive =
    ratings.length === subjects.length &&
    ratings.every((rating) => typeof rating === 'number' && rating >= 8)
  const completedAt =
    order.history?.find((event) => event.kind === 'order_completed')
      ?.occurredAt ?? null
  const summary = {
    id: order.id,
    title: order.receipt?.listing.title || order.snapshot.listing.title,
    imageUrl:
      order.receipt?.listing.photoUrls[0] ||
      order.snapshot.listing.photoUrls[0],
    sellerName: order.receipt?.participants.seller || order.snapshot.seller,
    sellerId: order.sellerId ?? undefined,
    completedAt,
    shopName:
      order.listingProvenance?.channel === 'shop'
        ? order.listingProvenance.shopName
        : undefined,
    shopLogo,
    fulfillment:
      order.v2?.terms.fulfillment ??
      order.receipt?.agreement.terms?.fulfillment,
  }
  return (
    <section
      className={`${profile.panel} ${styles.panel}`}
      aria-label="Order review"
    >
      <h4>Your Review</h4>
      <div className={styles.reviewLayout}>
        <img
          className={styles.reviewIllustration}
          src="/static/images/shop-plans/order-review.png"
          alt=""
        />
        <div className={styles.reviewContent}>
          {eligible && (
            <>
              <h4>How was your experience?</h4>
              <div className={styles.reviewStars} aria-hidden="true">
                {Array.from({ length: 5 }, (_, index) => (
                  <Star key={index} size={24} fill="currentColor" />
                ))}
              </div>
            </>
          )}
          {eligible && (
            <p className={styles.muted}>
              {hasReviewed
                ? 'You have a remaining review to complete.'
                : "You haven't reviewed this order yet."}
            </p>
          )}
          {eligible && (
            <ShiningButton
              variant={order.listingProvenance?.channel === 'shop' ? 'green' : 'purple'}
              desktopAppearance
              widthMode="intrinsic"
              showArrow={false}
              onClick={() => setOpen(true)}
            >
              Rate Order
            </ShiningButton>
          )}
          {reviewed && (
            <>
              <h4>
                {negative
                  ? "We're sorry about your experience."
                  : positive
                  ? "We're glad you had a great shopping experience!"
                  : 'Thank you for your review!'}
              </h4>
              <p className={styles.muted}>
                Your review is complete. Thank you for supporting the UU
                community.
              </p>
              {negative && (
                <>
                  <p className={styles.muted}>
                    If something went wrong, you can contact the{' '}
                    {order.listingProvenance?.channel === 'shop'
                      ? 'shop'
                      : 'seller'}{' '}
                    to discuss a possible resolution.
                  </p>
                  <p className={styles.muted}>
                    {order.listingProvenance?.channel === 'shop'
                      ? 'For serious misconduct, visit the shop page and use the reporting option if available to help keep UU safe.'
                      : 'For serious misconduct, report the listing if the reporting option is available and help keep UU safe.'}
                  </p>
                </>
              )}
            </>
          )}
          {!reviewed && saved?.orderId === order.id && saved.reviews.length > 0 && (
            <ShiningButton
              variant={order.listingProvenance?.channel === 'shop' ? 'green' : 'purple'}
              desktopAppearance
              widthMode="intrinsic"
              showArrow={false}
              onClick={() => setViewingReviews(true)}
            >
              View Review
            </ShiningButton>
          )}
          {loadingReviews && hasReviewed && !reviewed && (
            <Skeleton role="status" aria-label="Loading your review" style={{width: 120, height: 20}} />
          )}
          {!eligible && !reviewed && state && (
            <p className={styles.muted}>
              This order is not eligible for a Review.
            </p>
          )}
        </div>
      </div>
      {open && !reviewed && (
        <ReviewComposer
          orderId={order.id}
          order={summary}
          sections={subjects.map((item) => ({
            ...item,
            eligibility: isReviewed(item.subjectType) ? { eligible: false, alreadyReviewed: true, reason: 'already_reviewed', expiresAt: state?.[item.subjectType]?.expiresAt ?? null } : state?.[item.subjectType],
          }))}
          onClose={() => setOpen(false)}
          onSubmitted={(subject) => {
            setConfirmed((previous) => ({
              orderId: order.id,
              subjects: Array.from(
                new Set([
                  ...(previous?.orderId === order.id ? previous.subjects : []),
                  subject,
                ])
              ),
            }))
            onRefresh()
          }}
        />
      )}
      {!reviewed && viewingReviews && saved?.orderId === order.id && (
        <ReviewViewer
          orderId={order.id}
          reviews={saved.reviews}
          onClose={() => setViewingReviews(false)}
        />
      )}
    </section>
  )
}

function formatTimestamp(value: string | null | undefined) {
  if (!value || !Number.isFinite(Date.parse(value))) return 'Not recorded'
  return new Date(value).toLocaleString('en-CA', {
    timeZone: 'America/Toronto',
  })
}

function Timeline({ events }: { events: readonly OrderHistoryEvent[] }) {
  return (
    <ol className={styles.timeline} aria-label="Order timeline">
      {events.map((event) => (
        <li key={event.id} className={styles.timelineEvent}>
          <span className={styles.timelineMarker} aria-hidden="true" />
          <div>
            <strong>{event.label}</strong>
            <time dateTime={event.occurredAt}>
              {formatTimestamp(event.occurredAt)}
            </time>
            {event.actorRole && <p>{event.actorRole} recorded this event.</p>}
            {event.detail && <p>{event.detail}</p>}
          </div>
        </li>
      ))}
    </ol>
  )
}

export function OrderHistoryDetail({
  order,
  onBack,
  userId,
  reviewState,
  autoRate,
  onRateOpened,
}: {
  order: FormalOrder
  mode: OrderWorkspace
  onBack: () => void
  userId: string
  reviewState?: ReviewState
  autoRate?: boolean
  onRateOpened?: () => void
}) {
  const receipt = order.receipt
  const history = order.history || []
  const payment = orderHistoryPaymentPresentation(order)
  const outcome = orderHistoryOutcome(order)
  const terms = receipt?.agreement.terms ?? order.v2?.terms
  const completed = outcome.label === 'Completed'
  const eventAt = (kind: OrderHistoryEvent['kind']) =>
    history.find((event) => event.kind === kind)?.occurredAt
  const completedAt = eventAt('order_completed')
  const exchangeAt =
    eventAt('handoff_confirmed') ??
    eventAt('external_exchange_completed') ??
    eventAt('payment_paid') ??
    order.paymentPaidAt
  const hasExchangeEvidence = Boolean(
    exchangeAt ||
      eventAt('interac_buyer_reported') ||
      eventAt('interac_seller_confirmed') ||
      eventAt('courier_shipped') ||
      eventAt('courier_delivered')
  )
  const transactionRows: Array<[string, string]> = [
    ['Order ID', order.id],
    ['Buyer', receipt?.participants.buyer || order.snapshot.buyer],
    ['Seller', receipt?.participants.seller || order.snapshot.seller],
    ['Order created', formatTimestamp(order.createdAt)],
    [
      'Offer accepted',
      formatTimestamp(order.acceptedAt ?? eventAt('order_accepted')),
    ],
    [
      'Buyer confirmed Agreement',
      formatTimestamp(eventAt('agreement_buyer_confirmed')),
    ],
    [
      'Seller confirmed Agreement',
      formatTimestamp(eventAt('agreement_seller_confirmed')),
    ],
    [
      'Buyer reported e-Transfer',
      formatTimestamp(eventAt('interac_buyer_reported')),
    ],
    [
      'Seller confirmed receipt',
      formatTimestamp(eventAt('interac_seller_confirmed')),
    ],
    [
      'Payment recorded',
      formatTimestamp(receipt?.payment.paidAt ?? order.paymentPaidAt),
    ],
    ['Handoff confirmed', formatTimestamp(eventAt('handoff_confirmed'))],
    ['Order completed at', formatTimestamp(completedAt)],
  ].filter(
    ([label]) =>
      (label !== 'Buyer reported e-Transfer' &&
        label !== 'Seller confirmed receipt') ||
      (terms?.paymentMode === 'external' &&
        terms.paymentMethod === 'interac_etransfer')
  ) as Array<[string, string]>
  const printCompleted = () => {
    if (
      !terms ||
      !openCompletedOrderPrint({
        order,
        terms,
        role: order.buyerId === userId ? 'buyer' : 'seller',
        transactionRows,
      })
    )
      window.alert(
        'Unable to open the completed order print sheet. Allow pop-ups and retry.'
      )
  }
  const shop = order.listingProvenance?.channel === 'shop'
  const [orderIdCopied, setOrderIdCopied] = useState(false)

  const copyOrderId = async () => {
    try {
      await navigator.clipboard.writeText(order.id)
      setOrderIdCopied(true)
    } catch {
      setOrderIdCopied(false)
    }
  }

  return (
    <section
      className={`${detailStyles.detail} ${styles.detail}`}
      aria-label="Order history detail"
      data-formal-order={order.id}
      data-order-history="true"
      data-order-channel={shop ? 'shop' : 'resale'}
    >
      <button type="button" className={styles.backLink} onClick={onBack}>
        <ArrowLeft size={16} /> Back to History List
      </button>
      <header className={pageStyles.header}>
        <div className={pageStyles.headerCopy}>
          <p className={detailStyles.eyebrow}>ORDER #{orderNumber(order.id)}</p>
          <h3>{shop ? 'Shop Order History' : 'Resale Order History'}</h3>
          <p className={pageStyles.headerMeta}>
            Created {formatTimestamp(order.createdAt)}
          </p>
          <OrderListingProvenance provenance={order.listingProvenance} />
          <div className={styles.orderId}>
            <span>Order ID</span>
            <code>{order.id}</code>
            <button
              type="button"
              className={styles.copyOrderId}
              onClick={() => void copyOrderId()}
              aria-label={orderIdCopied ? 'Order ID copied' : 'Copy Order ID'}
              title={orderIdCopied ? 'Copied' : 'Copy Order ID'}
            >
              {orderIdCopied ? (
                <Check size={15} aria-hidden="true" />
              ) : (
                <Copy size={15} aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
        <div className={styles.headerActions}>
          {!completed && (
            <span
              className={`${pageStyles.statusBadge} ${pageStyles.statusTerminal}`}
            >
              {outcome.label}
            </span>
          )}
          {completed && order.v2 && terms && (
            <ShiningButton
              variant={shop ? 'green' : 'purple'}
              showArrow={false}
              desktopAppearance
              widthMode="intrinsic"
              onClick={printCompleted}
            >
              Print / Save PDF
            </ShiningButton>
          )}
        </div>
      </header>
      <OrderProgress
        steps={['Agreement', 'Exchange', 'Completed']}
        current={null}
        completed={completed ? 3 : hasExchangeEvidence ? 1 : 0}
        terminal
        embedded
        terminalLabel={outcome.label}
        dates={[null, exchangeAt, completedAt]}
      />
      {!completed && (
        <section
          className={pageStyles.statusPanel}
          aria-label="Order outcome summary"
        >
          <h4>{outcome.label}</h4>
          <p>{outcome.detail}</p>
          <p>
            Last recorded phase:{' '}
            {hasExchangeEvidence
              ? 'Exchange / Payment activity'
              : 'No confirmed exchange recorded'}
          </p>
        </section>
      )}
      <div className={styles.informationHeading}>
        <h4>Order Information</h4>
      </div>
      <div className={styles.historyColumns}>
        <div className={styles.historyInfoColumn}>
          <section
            className={`${profile.panel} ${styles.summary}`}
            aria-label="Order summary"
          >
            <div className={styles.summaryHeader}>
              <div className={styles.media}>
                {receipt?.listing.photoUrls.length ? (
                  <ListingMedia
                    images={receipt.listing.photoUrls.slice(0, 1)}
                    alt={receipt.listing.title}
                  />
                ) : (
                  <span>No photo recorded</span>
                )}
              </div>
              <dl className={`${detailStyles.amounts} ${styles.summaryIdentity}`}>
                <dt>Product</dt>
                <dd>{receipt?.listing.title || order.snapshot.listing.title}</dd>
                <dt>Listing type</dt>
                <dd>{shop ? 'Shop product' : 'Resale listing'}</dd>
              </dl>
            </div>
            <dl className={`${detailStyles.amounts} ${styles.summaryAmounts}`}>
              <dt>Item price</dt>
              <dd>
                {offerAmount(receipt?.agreement.itemCents ?? order.itemAmount)}
              </dd>
              {receipt?.agreement.deliveryCents !== null &&
                receipt?.agreement.deliveryCents !== undefined && (
                  <>
                    <dt>Delivery fee</dt>
                    <dd>{offerAmount(receipt.agreement.deliveryCents)}</dd>
                  </>
                )}
              {receipt?.agreement.serviceFeeCents !== null &&
                receipt?.agreement.serviceFeeCents !== undefined && (
                  <>
                    <dt>Service fee</dt>
                    <dd>{offerAmount(receipt.agreement.serviceFeeCents)}</dd>
                  </>
                )}
              <dt>Total</dt>
              <dd>
                {receipt?.agreement.buyerTotalCents === null ||
                receipt?.agreement.buyerTotalCents === undefined
                  ? 'Not finalized'
                  : offerAmount(receipt.agreement.buyerTotalCents)}
              </dd>
              {receipt?.listing.condition && (
                <>
                  <dt>Condition</dt>
                  <dd>{receipt.listing.condition}</dd>
                </>
              )}
              {shop && (
                <>
                  <dt>Order quantity</dt>
                  <dd>Not recorded for this order</dd>
                  <dt>Inventory at order time</dt>
                  <dd>Not recorded for this order</dd>
                </>
              )}
              <dt>Buyer</dt>
              <dd>{receipt?.participants.buyer || order.snapshot.buyer}</dd>
              <dt>Seller</dt>
              <dd>{receipt?.participants.seller || order.snapshot.seller}</dd>
            </dl>
          </section>
          <section
            className={`${profile.panel} ${styles.panel}`}
            aria-label="Transaction details"
          >
            <h4>Transaction Details</h4>
            <dl className={detailStyles.amounts}>
              <dt>Payment method</dt>
              <dd>{payment.title}</dd>
              {(terms?.paymentMode !== 'external' ||
                order.paymentStatus === 'refunded') && (
                <>
                  <dt>Payment status</dt>
                  <dd>{order.paymentStatus.replaceAll('_', ' ')}</dd>
                </>
              )}
              <dt>Fulfillment</dt>
              <dd>
                {terms?.fulfillment === 'on_campus'
                  ? 'Meeting'
                  : terms
                  ? 'Delivery'
                  : 'Not recorded'}
              </dd>
              {terms?.fulfillment === 'on_campus' && (
                <>
                  <dt>Agreed location</dt>
                  <dd>{terms.meetupLocation}</dd>
                  {terms.meetingLocationDetail && (
                    <>
                      <dt>Location details</dt>
                      <dd>{terms.meetingLocationDetail}</dd>
                    </>
                  )}
                  <dt>Agreed time</dt>
                  <dd>{formatTimestamp(terms.scheduledAt)}</dd>
                </>
              )}
              {terms?.fulfillment === 'delivery' && (
                <>
                  <dt>Delivery method</dt>
                  <dd>{terms.deliveryMethod.replaceAll('_', ' ')}</dd>
                  <dt>Dispatch date</dt>
                  <dd>{displayDeliveryDate(terms.dispatchDate)}</dd>
                  <dt>Estimated arrival date</dt>
                  <dd>{displayDeliveryDate(terms.estimatedArrivalDate)}</dd>
                  <dt>Delivery area</dt>
                  <dd>
                    {terms.deliveryArea
                      ? `${terms.deliveryArea.cityLabel}, ${terms.deliveryArea.provinceCode} ${terms.deliveryArea.postalPrefix}`
                      : 'Not recorded'}
                  </dd>
                </>
              )}
              {receipt?.fulfillment.confirmedMeetup &&
                (terms?.fulfillment !== 'on_campus' ||
                  receipt.fulfillment.confirmedMeetup.location !==
                    terms.meetupLocation ||
                  Date.parse(receipt.fulfillment.confirmedMeetup.scheduledAt) !==
                    Date.parse(terms.scheduledAt)) && (
                  <>
                    <dt>Confirmed meetup</dt>
                    <dd>{receipt.fulfillment.confirmedMeetup.location}</dd>
                    <dt>Confirmed time</dt>
                    <dd>
                      {formatTimestamp(
                        receipt.fulfillment.confirmedMeetup.scheduledAt
                      )}
                    </dd>
                  </>
                )}
              <dt>Fulfillment status</dt>
              <dd>{order.fulfillmentStatus.replaceAll('_', ' ')}</dd>
              {order.cancellation && (
                <>
                  <dt>Cancellation reason</dt>
                  <dd>{order.cancellation.reason}</dd>
                  {order.cancellation.note && (
                    <>
                      <dt>Cancellation note</dt>
                      <dd>{order.cancellation.note}</dd>
                    </>
                  )}
                </>
              )}
            </dl>
            {(completed ||
              order.paymentStatus === 'paid' ||
              order.paymentStatus === 'refunded' ||
              order.paymentStatus === 'processing' ||
              Boolean(order.paymentPaidAt || receipt?.payment.paidAt)) && (
              <p className={styles.muted}>{payment.detail}</p>
            )}
            {!completed && <p className={styles.muted}>{outcome.detail}</p>}
          </section>
        </div>
        <section
          className={`${profile.panel} ${styles.panel}`}
          aria-label="Recorded order events"
        >
          <h4>Order Timeline</h4>
          {history.length ? (
            <Timeline
              events={[...history].sort(
                (a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt)
              )}
            />
          ) : (
            <p>No dated Order events were recorded.</p>
          )}
          {completed && !completedAt && (
            <p className={styles.muted}>Order completion time is not recorded.</p>
          )}
          {order.cancellation && (
            <div className={styles.cancellation}>
              <strong>Cancellation stage unavailable</strong>
              <p>
                The stored Order records the cancellation, but not its exact
                workflow stage.
              </p>
              <p>Cancelled by {order.cancellation.byRole}</p>
            </div>
          )}
        </section>
      </div>
      <ReviewActions
        order={order}
        userId={userId}
        state={reviewState}
        autoRate={autoRate}
        onRateOpened={onRateOpened}
        onRefresh={() =>
          window.dispatchEvent(new Event('marketplace-orders-changed'))
        }
      />
    </section>
  )
}
