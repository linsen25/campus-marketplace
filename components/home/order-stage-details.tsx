import { displayDeliveryDate } from '@/lib/offer-delivery-dates'
import { CalendarDays, MapPin, Tag } from 'lucide-react'

import { ListingMedia } from '@/components/listings/listing-media'
import type { useOrderFlow } from '@/hooks/use-order-flow'
import { offerAmount } from '@/lib/offer-amount'
import { offerPaymentLabel } from '@/lib/offer-payment-method'
import type { OrderPage } from '@/lib/order-presentation'
import type { OfferTerms } from '@/types/offer'
import type { FormalOrder } from '@/types/order'

import { OrderCountdown } from './order-countdown'
import { PrivateAddress } from './order-current-step'
import styles from './order-detail-preview.module.css'
import pageStyles from './order-stage-page.module.css'
import profile from './profile.module.css'

function ConfirmedFulfillment({ terms }: { terms: OfferTerms }) {
  const mode = terms.fulfillment === 'on_campus' ? 'Meeting' : 'Delivery'
  return (
    <dl className={styles.amounts}>
      <dt>Payment method</dt>
      <dd>{offerPaymentLabel(terms)}</dd>
      <dt>Fulfillment</dt>
      <dd>{mode}</dd>
      {terms.fulfillment === 'delivery' && (
        <>
          <dt>Delivery subtype</dt>
          <dd>
            {terms.deliveryMethod === 'courier' ? 'Courier' : 'Seller delivery'}
          </dd>
        </>
      )}
      {terms.fulfillment === 'on_campus' ? (
        <>
          <dt>Meeting location</dt>
          <dd>{terms.meetupLocation}</dd>
          {terms.meetingLocationDetail && (
            <>
              <dt>Location details</dt>
              <dd>{terms.meetingLocationDetail}</dd>
            </>
          )}
          <dt>Date / time</dt>
          <dd>
            {new Date(terms.scheduledAt).toLocaleString('en-CA', {
              timeZone: 'America/Toronto',
            })}{' '}
            (Toronto)
          </dd>
        </>
      ) : (
        <>
          <dt>Dispatch date</dt>
          <dd>{displayDeliveryDate(terms.dispatchDate)}</dd>
          <dt>Estimated arrival date</dt>
          <dd>{displayDeliveryDate(terms.estimatedArrivalDate)}</dd>
          <dt>Delivery area</dt>
          <dd>
            {terms.deliveryArea?.cityLabel}, {terms.deliveryArea?.provinceCode}{' '}
            {'\u00b7'} {terms.deliveryArea?.postalPrefix}
          </dd>
        </>
      )}
      {terms.note && (
        <>
          <dt>Note</dt>
          <dd>{terms.note}</dd>
        </>
      )}
    </dl>
  )
}

function OrderEconomics({
  order,
  role,
}: {
  order: FormalOrder
  role: 'buyer' | 'seller'
}) {
  if (!order.economics || !order.v2)
    return <p role="alert">Economics unavailable. Refresh the Order.</p>
  const money = order.economics
  return (
    <section
      aria-label={role === 'buyer' ? 'Buyer economics' : 'Seller economics'}
    >
      <dl className={styles.amounts}>
        <dt>Agreed item price</dt>
        <dd>{offerAmount(money.itemCents)}</dd>
        {order.v2.terms.fulfillment === 'delivery' && (
          <>
            <dt>Delivery fee</dt>
            <dd>{offerAmount(money.deliveryCents)}</dd>
          </>
        )}
        {role === 'buyer' ? (
          <>
            <dt>Buyer Protection fee</dt>
            <dd>{offerAmount(money.buyerServiceFeeCents)}</dd>
            <dt>Total</dt>
            <dd>{offerAmount(money.buyerTotalCents)}</dd>
          </>
        ) : (
          <>
            <dt>Seller platform fee</dt>
            <dd>{offerAmount(money.sellerPlatformFeeCents)}</dd>
            <dt>Seller transaction amount</dt>
            <dd>{offerAmount(money.sellerGrossCents)}</dd>
          </>
        )}
      </dl>
      {order.v2.terms.paymentMode !== 'external' &&
        order.lifecycle === 'cancelled' &&
        ['pending', 'failed'].includes(order.paymentStatus) &&
        !order.paymentPaidAt && (
          <p>Payment not completed. No payment was charged.</p>
        )}
    </section>
  )
}

type StageProps = {
  order: FormalOrder
  role: 'buyer' | 'seller'
  terms: OfferTerms
  flow: ReturnType<typeof useOrderFlow>
  page: OrderPage
  offset: number
  status: string
}
function AgreementDetails({ order, role, terms }: StageProps) {
  const listing = order.snapshot.listing
  return (
    <section
      className={`${profile.panel} ${pageStyles.details}`}
      aria-label="Agreement / Terms"
    >
      <div className={pageStyles.productSummary}>
        <div className={pageStyles.productMedia}>
          {listing.photoUrls.length ? (
            <ListingMedia
              images={listing.photoUrls.slice(0, 1)}
              alt={listing.title}
            />
          ) : (
            <span>No photo available</span>
          )}
        </div>
        <div>
          <h5>{listing.title}</h5>
          <p>
            {order.v2!.condition} · {listing.category}
          </p>
        </div>
        <strong>{offerAmount(order.v2!.terms.itemAmountCents)}</strong>
      </div>
      <OrderEconomics order={order} role={role} />
      <ConfirmedFulfillment terms={terms} />
    </section>
  )
}
function PaymentDetails({ order, role, flow, offset }: StageProps) {
  const data = flow.data
  const deadline =
    data?.checkout?.paymentDeadlineAt || data?.checkout?.checkoutClaimDeadlineAt
  return (
    <>
      {' '}
      <OrderEconomics order={order} role={role} />
      {order.v2?.terms.paymentMode === 'external' ? (
        <>
          <p>Paid outside UU · No UU payment protection</p>
          <p>
            External exchange:{' '}
            {flow.data?.fulfillment.externalExchange?.status.replaceAll(
              '_',
              ' '
            ) ?? 'Unavailable'}
          </p>
        </>
      ) : (
        <p>Payment: {order.paymentStatus.replaceAll('_', ' ')}</p>
      )}
      {deadline &&
        order.lifecycle === 'open' &&
        ['pending', 'failed'].includes(order.paymentStatus) && (
          <OrderCountdown
            expiresAt={Date.parse(deadline)}
            serverOffsetMs={offset}
            suffix={
              data?.checkout?.checkoutStartedAt
                ? 'payment window remaining'
                : 'to start checkout'
            }
          />
        )}
    </>
  )
}
function ProtectionDetails({ flow, offset }: StageProps) {
  const data = flow.data
  return (
    <>
      {' '}
      <p>
        {data?.fulfillment.protectionHold
          ? 'Protection on hold · Case open'
          : 'Protection active'}
      </p>
      {data?.fulfillment.protectionStartedAt && (
        <p>
          Started:{' '}
          {new Date(data.fulfillment.protectionStartedAt).toLocaleString()}
        </p>
      )}
      {data?.fulfillment.protectionExpiresAt && (
        <OrderCountdown
          expiresAt={Date.parse(data.fulfillment.protectionExpiresAt)}
          serverOffsetMs={offset}
          protection={true}
          suffix="remaining"
        />
      )}
      {data?.fulfillment.caseState && (
        <p>Case status: {data.fulfillment.caseState}</p>
      )}
    </>
  )
}
function CompletionDetails({ order, status, page, flow }: StageProps) {
  return (
    <>
      {' '}
      <p>{status}</p>
      {order.v2?.terms.paymentMode === 'external' ? (
        <>
          <p>Paid outside UU · No UU payment protection</p>
          <p>
            External exchange:{' '}
            {flow.data?.fulfillment.externalExchange?.status.replaceAll(
              '_',
              ' '
            ) ?? 'Unavailable'}
          </p>
        </>
      ) : (
        <p>Payment: {order.paymentStatus.replaceAll('_', ' ')}</p>
      )}
      {order.v2?.terms.paymentMode === 'external' && (
        <>
          {flow.data?.fulfillment.externalExchange?.buyerConfirmedAt && (
            <p>
              Buyer confirmed:{' '}
              {new Date(
                flow.data.fulfillment.externalExchange.buyerConfirmedAt
              ).toLocaleString()}
            </p>
          )}
          {flow.data?.fulfillment.externalExchange?.sellerConfirmedAt && (
            <p>
              Seller confirmed:{' '}
              {new Date(
                flow.data.fulfillment.externalExchange.sellerConfirmedAt
              ).toLocaleString()}
            </p>
          )}
        </>
      )}
      {order.cancellation && (
        <p>
          {order.cancellation.reason} ·{' '}
          {new Date(order.cancellation.at).toLocaleString()}
        </p>
      )}
      {order.expiredAt && (
        <p>Expired: {new Date(order.expiredAt).toLocaleString()}</p>
      )}
      {page === 'completed' && order.v2?.terms.paymentMode !== 'external' && (
        <p>Payout status: {order.payoutStatus.replaceAll('_', ' ')}</p>
      )}
    </>
  )
}
function FulfillmentDetails({ order, role, flow, terms }: StageProps) {
  const data = flow.data
  const campus = terms.fulfillment === 'on_campus'
  const courier =
    terms.fulfillment === 'delivery' && terms.deliveryMethod === 'courier'
  return (
    <>
      {' '}
      <dl className={styles.amounts}>
        <dt>
          <Tag size={16} aria-hidden="true" />
          Agreed item price
        </dt>
        <dd>{offerAmount(terms.itemAmountCents)}</dd>
        {terms.fulfillment === 'on_campus' && (
          <>
            <dt>
              <MapPin size={16} aria-hidden="true" />
              Meeting location
            </dt>
            <dd>{terms.meetupLocation}</dd>
            <dt>
              <CalendarDays size={16} aria-hidden="true" />
              Date / time
            </dt>
            <dd>
              {new Date(terms.scheduledAt).toLocaleString('en-CA', {
                timeZone: 'America/Toronto',
              })}{' '}
              (Toronto)
            </dd>
          </>
        )}
      </dl>
      {!campus && <ConfirmedFulfillment terms={terms} />}
      {!campus && (role === 'buyer' || order.paymentStatus === 'paid') && (
        <PrivateAddress address={data?.checkout || null} />
      )}{' '}
      {!campus && data?.fulfillment.deliveryStartedAt && (
        <p>
          Delivery started:{' '}
          {new Date(data.fulfillment.deliveryStartedAt).toLocaleString()}
        </p>
      )}
      {courier && data?.courier?.shippedAt && (
        <p>
          Shipped · {data.courier.carrierLabel} ·{' '}
          {data.courier.trackingReference}
        </p>
      )}
      {courier && data?.courier?.deliveredAt && (
        <p>Received: {new Date(data.courier.deliveredAt).toLocaleString()}</p>
      )}
      {data?.fulfillment.handoffConfirmedAt && (
        <p>
          Handoff confirmed:{' '}
          {new Date(data.fulfillment.handoffConfirmedAt).toLocaleString()}
        </p>
      )}
    </>
  )
}
export function OrderStageDetails(props: StageProps) {
  if (props.page === 'review') return <AgreementDetails {...props} />
  let title = 'Delivery Details'
  let content = <FulfillmentDetails {...props} />
  if (props.terms.fulfillment === 'on_campus') title = 'Meeting Details'
  else if (props.terms.deliveryMethod === 'courier') title = 'Shipping Details'
  if (props.page === 'payment') {
    title = 'Price Details'
    content = <PaymentDetails {...props} />
  }
  if (props.page === 'protection') {
    title = 'Protection Details'
    content = <ProtectionDetails {...props} />
  }
  if (props.page === 'completed' || props.page === 'closed') {
    title = props.page === 'completed' ? 'Completion Details' : 'Order outcome'
    content = <CompletionDetails {...props} />
  }
  return (
    <section
      className={`${profile.panel} ${pageStyles.details}`}
      aria-label={title}
    >
      <h4>{title}</h4>
      {content}
    </section>
  )
}
