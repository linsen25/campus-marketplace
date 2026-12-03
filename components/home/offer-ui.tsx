import { LoadingLine } from '@/components/ui/data-loading-skeletons'
import { X } from 'lucide-react'

import ShiningButton from '@/components/animata/button/shining-button'
import { useEffect, useRef, useState } from 'react'

import { ListingMedia } from '@/components/listings/listing-media'
import { ActionRow } from '@/components/ui/action-row'
import { FadingDialog } from '@/components/ui/fading-dialog'
import { offerAmount } from '@/lib/offer-amount'
import { displayDeliveryDate } from '@/lib/offer-delivery-dates'
import { offerEconomics } from '@/lib/offer-economics'
import { offerPaymentLabel } from '@/lib/offer-payment-method'
import { readOrderFlow } from '@/lib/order-flow-api'

import type { ChatListing } from '@/types/conversation'
import type { Agreement, Offer, OfferTerms } from '@/types/offer'

import workspace from '../listings/listing-workspace.module.css'

import { OfferTimelineCard } from './offer-timeline-card'
import styles from './offer-ui.module.css'

export { OfferEditor } from './offer-editor'

function OfferMedia({ listing, orderId }: { listing: ChatListing; orderId?: string | null }) {
  const [snapshot, setSnapshot] = useState<{
    orderId: string
    photos: string[]
    failed: boolean
  } | null>(null)
  useEffect(() => {
    if (!orderId) return
    let current = true
    void readOrderFlow<Array<{ previewUrl: string }>>(orderId, 'snapshot-media')
      .then((media) => {
        if (current) setSnapshot({ orderId, photos: media.map((image) => image.previewUrl), failed: false })
      })
      .catch(() => {
        if (current) setSnapshot({ orderId, photos: [], failed: true })
      })
    return () => { current = false }
  }, [orderId])
  const resolved = snapshot?.orderId === orderId ? snapshot : null
  const photos = orderId ? resolved?.photos || [] : listing.photoUrls
  const placeholder = resolved?.failed
    ? 'Unable to load Order photos'
    : 'No photo available'
  return (
    <div className={styles.media}>
      {photos.length ? (
        <ListingMedia images={photos} alt={listing.title} />
      ) : orderId && !resolved ? (
        <LoadingLine label="Loading photos" width="100%" height={120} />
      ) : (
        <span className={workspace.photoPlaceholder} role={resolved?.failed ? 'alert' : 'status'}>{placeholder}</span>
      )}
    </div>
  )
}
function offerExplanation(status: Offer['status']) {
  if (status === 'Accepted')
    return 'This offer was accepted.'
  if (status === 'Closed') return 'Listing no longer available'
  return 'A proposal only. No charge or Order has been created.'
}
export function OfferTermsSummary({
  terms,
  showItemOffer = true,
  showDeliveryFee = true,
  showDeliveryArea = true,
}: {
  terms: OfferTerms
  showItemOffer?: boolean
  showDeliveryFee?: boolean
  showDeliveryArea?: boolean
}) {
  return (
    <dl className={styles.terms}>
      {showItemOffer && (
        <>
          <dt>Item offer</dt>
          <dd>{offerAmount(terms.itemAmountCents)}</dd>
        </>
      )}
      <dt>Fulfillment</dt>
      <dd>{terms.fulfillment === 'on_campus' ? 'Meeting' : 'Delivery'}</dd>
      <dt>Payment method</dt>
      <dd>{offerPaymentLabel(terms)}</dd>
      {terms.fulfillment === 'on_campus' ? (
        <>
          <dt>Meeting location</dt>
          <dd>{terms.meetupLocation}</dd>
          {terms.meetingLocationDetail && (
            <>
              <dt>Destination detail</dt>
              <dd>{terms.meetingLocationDetail}</dd>
            </>
          )}
          <dt>Meeting date / time</dt>
          <dd>
            {new Date(terms.scheduledAt).toLocaleString('en-CA', {
              timeZone: 'America/Toronto',
              dateStyle: 'medium',
              timeStyle: 'short',
            })}{' '}
            (Toronto)
          </dd>
        </>
      ) : (
        <>
          {showDeliveryFee && <><dt>Delivery fee</dt><dd>{offerAmount(terms.deliveryFeeCents)}</dd></>}
          <dt>Delivery method</dt>
          <dd>
            {terms.deliveryMethod === 'courier'
              ? 'Courier / shipping'
              : 'Seller delivery'}
          </dd>
          <dt>Dispatch date</dt>
          <dd>{displayDeliveryDate(terms.dispatchDate)}</dd>
          <dt>Estimated arrival date</dt>
          <dd>{displayDeliveryDate(terms.estimatedArrivalDate)}</dd>
          {showDeliveryArea && terms.deliveryArea && (
            <>
              <dt>Delivery area</dt>
              <dd>
                {terms.deliveryArea.cityLabel},{' '}
                {terms.deliveryArea.provinceCode} ·{' '}
                {terms.deliveryArea.postalPrefix}
              </dd>
            </>
          )}
        </>
      )}
      {terms.note && (
        <>
          <dt>
            {terms.fulfillment === 'delivery'
              ? 'Delivery note / terms'
              : 'Note'}
          </dt>
          <dd className={styles.note}>{terms.note}</dd>
        </>
      )}
    </dl>
  )
}
export function OfferEconomicsSummary({
  terms,
  buyer,
  askingPrice,
  accepted = true,
  showItemPrice = true,
}: {
  terms: OfferTerms
  buyer: boolean
  askingPrice?: number
  accepted?: boolean
  showItemPrice?: boolean
}) {
  const money = offerEconomics(terms)
  return (
    <dl className={styles.terms}>
      {askingPrice !== undefined && (
        <>
          <dt>Original asking price</dt>
          <dd>{offerAmount(askingPrice)}</dd>
        </>
      )}
      {showItemPrice && (
        <>
          <dt>{accepted ? 'Agreed item price' : 'Current Offer price'}</dt>
          <dd>{offerAmount(money.item)}</dd>
        </>
      )}
      {terms.fulfillment === 'delivery' && (
        <>
          <dt>Delivery fee</dt>
          <dd>{offerAmount(money.delivery)}</dd>
        </>
      )}
      <dt>{buyer ? 'Buyer Protection fee' : 'Seller platform fee'}</dt>
      <dd>{offerAmount(buyer ? money.fee : money.sellerFee)}</dd>
      <dt>{buyer ? 'Total' : 'Seller transaction amount'}</dt>
      <dd>{offerAmount(buyer ? money.total : money.sellerGross)}</dd>
    </dl>
  )
}
// eslint-disable-next-line complexity -- Recipient/owner lifecycle controls share the existing dialog and one async action guard.
export function OfferCard({
  offer,
  listing,
  viewerId,
  participantName,
  blocked,
  canEdit,
  onEdit,
  onAccept,
  onDeny,
  linkedAgreement,
  notificationEntry,
}: {
  offer: Offer
  listing: ChatListing
  viewerId: string
  participantName: string
  blocked: boolean
  canEdit: boolean
  onEdit: (offer: Offer) => void
  onWithdraw: (offer: Offer) => Promise<void>
  onAccept?: (offer: Offer, command: string) => Promise<void>
  onDeny?: (offer: Offer, command: string) => Promise<void>
  onViewOrder?: (offer: Offer) => void
  linkedAgreement?: Agreement
  notificationEntry?: string
}) {
  const [open, setOpen] = useState(false)
  const consumedNotification = useRef<string>()
  useEffect(() => {
    if (
      notificationEntry &&
      consumedNotification.current !== notificationEntry
    ) {
      consumedNotification.current = notificationEntry
      setOpen(true)
    }
  }, [notificationEntry])
  const [pendingAction, setPendingAction] = useState<'accept' | 'deny' | null>(null)
  const pending = pendingAction !== null
  const [error, setError] = useState('')
  const busy = useRef(false)
  const accepted = useRef(false)
  const commands = useRef<{ accept?: string; deny?: string }>({})
  const own = offer.senderId === viewerId
  const active = offer.status === 'Active' && !blocked && !accepted.current
  const status =
    offer.status === 'Closed' ? 'No longer available' : offer.status
  const direction = offer.senderId === offer.buyerId ? 'Buyer' : 'Seller'
  const channel = listing.provenance?.channel ?? listing.live?.listingChannel
  const shopOffer = channel === 'shop'
  const shopName = listing.provenance?.channel === 'shop'
    ? listing.provenance.shopName
    : listing.live?.shop?.shopName
  const actionVariant = shopOffer ? 'green' : 'purple'
  const fields = Array.from(new Set(offer.changedFields || []))
  const invalidAcceptedOrder =
    offer.status === 'Accepted' &&
    linkedAgreement?.id === offer.linkedOrderId &&
    linkedAgreement?.offerId === offer.id &&
    (linkedAgreement.status === 'cancelled' ||
      linkedAgreement.status === 'expired')
  const close = () => {
    if (!pending) setOpen(false)
  }
  const act = async (kind: 'accept' | 'deny') => {
    if (busy.current || !active || own || offer.recipientId !== viewerId) return
    if (kind === 'accept' && !offer.canAccept) return
    const action = kind === 'accept' ? onAccept : onDeny
    if (!action) return
    busy.current = true
    setPendingAction(kind)
    setError('')
    try {
      if (!commands.current[kind]) commands.current[kind] = crypto.randomUUID()
      const command = commands.current[kind] as string
      await action(offer, command)
      if (kind === 'accept' && !offer.sharedAgreement) accepted.current = true
      setOpen(false)
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : 'Unable to update Offer. Refresh and retry.'
      )
    } finally {
      busy.current = false
      setPendingAction(null)
    }
  }
  if (offer.status === 'Withdrawn')
    return (
      <small className={styles.tombstone}>
        {own ? 'You' : participantName} withdrew an offer.
      </small>
    )
  return (
    <div>
      <OfferTimelineCard
        id={offer.id}
        own={own}
        direction={direction}
        status={status}
        positive={
          ['Active', 'Accepted'].includes(offer.status) && !invalidAcceptedOrder
        }
        amountCents={offer.terms.itemAmountCents}
        fields={fields}
        counter={offer.mutationKind === 'counter'}
        onOpen={() => setOpen(true)}
      >
        {open && (
          <FadingDialog
            className={`${styles.dialog} ${styles.detailDialog}`}
            data-offer-detail-theme={shopOffer ? 'shop' : 'resale'}
            // Focus the mobile dialog itself without scrolling to a bottom action.
            focusAtTop={
              typeof window !== 'undefined' &&
              window.matchMedia('(max-width: 767px)').matches
            }
            aria-labelledby={`offer-${offer.id}`}
            onRequestClose={close}
          >
            <header className={styles.offerDetailHeader}>
              <div>
                <h3 id={`offer-${offer.id}`}>Offer · {status}</h3>
                <p>{direction} Offer{channel ? ` · ${shopOffer ? 'Shop' : 'Resale'}` : ''}</p>
              </div>
              <button
                type="button"
                className={styles.offerDetailClose}
                aria-label="Close Offer details"
                title="Close"
                disabled={pending}
                onClick={close}
              >
                <X size={20} aria-hidden={true} />
              </button>
            </header>
            <div className={styles.expanded}>
              <div className={styles.offerProduct}>
                <OfferMedia listing={listing} orderId={offer.status === 'Accepted' ? offer.linkedOrderId : null} />
                <div className={styles.offerProductInfo}>
                  <h4>{listing.title}</h4>
                  {shopOffer && shopName && <p>{shopName}</p>}
                  <dl className={styles.primaryOffer}>
                    <dt>Item offer</dt>
                    <dd>{offerAmount(offer.terms.itemAmountCents)}</dd>
                  </dl>
                </div>
              </div>
              <section className={styles.detailInfo}>
                <section className={styles.offerSection} aria-label="Exchange terms">
                  <h4>Exchange terms</h4>
                  <OfferTermsSummary terms={offer.terms} showItemOffer={false} />
                </section>
                <section className={styles.offerSection} aria-label="Payment summary">
                  <h4>Payment summary</h4>
                  <OfferEconomicsSummary
                    terms={offer.terms}
                    buyer={viewerId === offer.buyerId}
                    showItemPrice={false}
                  />
                </section>
                {fields.length > 0 && (
                  <p className={styles.detailChanges}>
                    <strong>Changed terms:</strong>{' '}
                    <span>{fields.join(' · ')}</span>
                  </p>
                )}
                <p className={workspace.hint}>
                  {offerExplanation(offer.status)}
                </p>
              </section>
            </div>
            {error && <p role="alert">{error}</p>}
            {offer.acceptBlockReason && active && (
              <p>
                This Offer is not currently executable. Refresh and review the
                Listing.
              </p>
            )}
            {active && (
              <ActionRow align={own ? 'end' : 'between'}>
                {active && !own && offer.recipientId === viewerId && (
                  <>
                    <span className={`${styles.offerDetailPill} ${styles.offerDenyAction}`}>
                      <ShiningButton
                        variant="red"
                        desktopAppearance={true}
                        showArrow={false}
                        loading={pendingAction === 'deny'}
                        disabled={pending || !onDeny}
                        onClick={() => void act('deny')}
                      >
                        Deny
                      </ShiningButton>
                    </span>
                    <span className={styles.offerDetailPill}>
                      <ShiningButton
                        variant={actionVariant}
                        desktopAppearance={true}
                        loading={pendingAction === 'accept'}
                        showArrow={false}
                        disabled={
                          pending || !active || !offer.canAccept || !onAccept
                        }
                        onClick={() => void act('accept')}
                      >
                        {pendingAction === 'accept' ? 'Agreeing...' : 'Agree'}
                      </ShiningButton>
                    </span>
                  </>
                )}
                {active && own && (
                  <span className={styles.reviseAction}>
                    <ShiningButton
                      variant={actionVariant}
                      desktopAppearance
                      disabled={pending || !canEdit}
                      onClick={() => {
                        setOpen(false)
                        onEdit(offer)
                      }}
                    >
                      Revise Offer
                    </ShiningButton>
                  </span>
                )}
              </ActionRow>
            )}
          </FadingDialog>
        )}
      </OfferTimelineCard>
    </div>
  )
}
