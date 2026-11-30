'use client'

import { useRef, useState } from 'react'

import { Input } from '@/components/@ui/input/input'
import light from '@/components/@ui/input/light-input.module.css'
import ShiningButton from '@/components/animata/button/shining-button'
import MultiStepForm from '@/components/multi-step-form'
import type { WizardStep } from '@/components/multi-step-form'
import { ListingMedia } from '@/components/listings/listing-media'
import { MeetingLocationInput } from '@/components/listings/meeting-location-input'
import FilterInteraction from '@/components/filter-interaction'
import { DialogCloseButton } from '@/components/ui/dialog-close-button'
import { FadingDialog } from '@/components/ui/fading-dialog'
import { offerAmount, parseOfferAmount } from '@/lib/offer-amount'
import { offerChangedFields } from '@/lib/offer-changes'
import {
  combineLocalDateAndTime,
  validateNewOrderSchedule,
} from '@/lib/order-schedule-preview'
import type { ScheduleDraft } from '@/lib/order-schedule-preview'
import type { ChatListing } from '@/types/conversation'
import type { ListingPaymentMode } from '@/types/listing'
import type { MeetingPlaceReference } from '@/types/meeting-location'
import type { Offer, OfferTerms } from '@/types/offer'

import workspace from '../listings/listing-workspace.module.css'

import { OfferEconomicsSummary, OfferTermsSummary } from './offer-ui'
import styles from './offer-ui.module.css'
import { OrderScheduleField } from './order-schedule-field'
import wizard from '@/components/multi-step-form.module.css'
import { SegmentedControl } from '@/components/ui/segmented-control'

function decimal(cents: number) {
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`
}

function offerPaymentMode(value?: ListingPaymentMode): 'external' | 'uu_pay' {
  return value === 'external' ||
    value === 'in_person' ||
    value === 'interac_etransfer'
    ? 'external'
    : 'uu_pay'
}

function offerExternalMethod(
  terms: OfferTerms | undefined,
  listingMode?: ListingPaymentMode
): 'interac_etransfer' | 'in_person' {
  if (
    terms?.paymentMode === 'external' &&
    (terms.paymentMethod === 'interac_etransfer' ||
      terms.paymentMethod === 'in_person')
  )
    return terms.paymentMethod
  return listingMode === 'interac_etransfer' ? 'interac_etransfer' : 'in_person'
}

function OfferSummary({ listing }: { listing: ChatListing }) {
  const image = listing.photoUrls[0]
  return (
    <div className={styles.listingSummary}>
      {image ? (
        <ListingMedia images={[image]} alt={listing.title} />
      ) : (
        <div aria-hidden={true} />
      )}
      <div>
        <h3>{listing.title}</h3>
        <p>Asking {offerAmount(listing.live?.price ?? listing.price)}</p>
      </div>
    </div>
  )
}

// eslint-disable-next-line complexity -- Existing two fulfillment contracts retain their independent validation.
export function OfferEditor({
  listing,
  initial,
  reference,
  viewerId,
  buyer = true,
  newRound = false,
  onClose,
  onSend,
}: {
  listing: ChatListing
  initial?: Offer
  reference?: Offer
  viewerId: string
  buyer?: boolean
  newRound?: boolean
  onClose: () => void
  onSend: (terms: OfferTerms) => Promise<void>
}) {
  const original = reference?.terms ?? initial?.terms
  const askingPrice = listing.live?.price ?? listing.price
  const [price, setPrice] = useState(
    decimal(original?.itemAmountCents ?? askingPrice)
  )
  const [mode, setMode] = useState<'delivery' | 'on_campus' | null>(
    original?.fulfillment ??
      (listing.live?.preferredFulfillment === 'DELIVERY'
        ? 'delivery'
        : 'on_campus')
  )
  const [location, setLocation] = useState(
    original?.fulfillment === 'on_campus'
      ? original.meetupLocation
      : listing.live?.meetingLocation?.label ?? ''
  )
  const [locationDetails, setLocationDetails] = useState(
    original?.fulfillment === 'on_campus'
      ? original.meetingLocationDetail ?? ''
      : ''
  )
  const initialMeeting =
    original?.fulfillment === 'on_campus'
      ? {
          provider: original.meetupLocationProvider,
          placeId: original.meetupPlaceId,
        }
      : listing.live?.meetingLocation
  const [meetingReference, setMeetingReference] =
    useState<MeetingPlaceReference | null>(
      initialMeeting?.provider && initialMeeting.placeId
        ? { provider: 'google', placeId: initialMeeting.placeId }
        : null
    )
  const date =
    original?.fulfillment === 'on_campus'
      ? new Date(original.scheduledAt)
      : undefined
  const [schedule, setSchedule] = useState<ScheduleDraft>({
    mode: 'scheduled',
    date,
    time: date
      ? `${String(date.getHours()).padStart(2, '0')}:${String(
          date.getMinutes()
        ).padStart(2, '0')}`
      : '',
  })
  const [fee, setFee] = useState(
    original?.fulfillment === 'delivery'
      ? decimal(original.deliveryFeeCents)
      : decimal(listing.live?.estimatedDeliveryFeeCents ?? 0)
  )
  const [method, setMethod] = useState<'' | 'courier' | 'seller_delivery'>(
    original?.fulfillment === 'delivery' ? original.deliveryMethod : ''
  )
  const [portalHost, setPortalHost] = useState<HTMLDivElement | null>(null)
  const [deliveryMethodOpen, setDeliveryMethodOpen] = useState(false)
  const [provinceOpen, setProvinceOpen] = useState(false)
  const [note] = useState(original?.note ?? '')
  const originalArea =
    original?.fulfillment === 'delivery' ? original.deliveryArea : undefined
  const [province, setProvince] = useState(originalArea?.provinceCode ?? 'ON')
  const [city, setCity] = useState(originalArea?.cityLabel ?? '')
  const [postalPrefix, setPostalPrefix] = useState(
    originalArea?.postalPrefix ?? ''
  )
  const [paymentMode, setPaymentMode] = useState<'external' | 'uu_pay'>(
    original
      ? original.paymentMode ?? 'uu_pay'
      : offerPaymentMode(listing.live?.preferredPaymentMode)
  )
  // Offer storage only distinguishes UU versus external payment. Keep the
  // two external choices visually distinct while this dialog is open.
  const [externalMethod, setExternalMethod] = useState(() =>
    offerExternalMethod(original, listing.live?.preferredPaymentMode)
  )
  const [reviewTerms, setReviewTerms] = useState<OfferTerms | null>(null)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const lock = useRef(false)
  const close = () => {
    if (pending) return
    onClose()
  }
  const shopOffer = listing.provenance?.channel === 'shop'
  const offerTheme = shopOffer ? 'shop' : 'resale'
  const editorTitle = initial
    ? initial.senderId === viewerId
      ? 'Revise Offer'
      : 'Counter Offer'
    : newRound
    ? 'Make a New Offer'
    : shopOffer ? 'Make a Shop Offer' : 'Make a Resale Offer'
  const action = initial
    ? initial.senderId === viewerId
      ? 'Send Revised Offer'
      : 'Send Counter Offer'
    : 'Send Offer'
  const validatePrice = () => {
    const amount = parseOfferAmount(price, true)
    if (amount === null) {
      setError(
        'Enter a valid non-negative Offer amount, with up to two decimal places.'
      )
      return false
    }
    setError('')
    return true
  }
  const validateFulfillment = () => {
    if (!mode) {
      setError('Choose Meeting or Delivery.')
      return false
    }
    setError('')
    return true
  }
  const buildReview = () => {
    const amount = parseOfferAmount(price, true)
    const deliveryFee = parseOfferAmount(fee, true)
    if (
      !validatePrice() ||
      !validateFulfillment() ||
      amount === null ||
      !mode
    ) {
      if (!mode) setError('Choose Meeting or Delivery.')
      return false
    }
    const common = {
      itemAmountCents: amount,
      currency: 'CAD' as const,
      note: note.trim(),
      paymentMode: mode === 'delivery' ? ('uu_pay' as const) : paymentMode,
      paymentModeVersion: 1 as const,
      paymentMethod:
        mode === 'delivery' || paymentMode === 'uu_pay'
          ? ('uu_pay' as const)
          : externalMethod,
    }
    if (amount === 0 && (mode !== 'on_campus' || paymentMode === 'uu_pay')) {
      setError('CA$0.00 Offers require Meeting and an offline payment method.')
      return false
    }
    if (mode === 'on_campus') {
      const valid = validateNewOrderSchedule(schedule)
      const scheduled =
        schedule.date && combineLocalDateAndTime(schedule.date, schedule.time)
      if (!location.trim() || !valid.valid || !scheduled) {
        setError(
          !location.trim()
            ? 'Enter a public meetup location.'
            : valid.valid
            ? 'Choose a valid meeting date and time.'
            : valid.message
        )
        return false
      }
      setReviewTerms({
        ...common,
        fulfillment: 'on_campus',
        meetupLocation: location.trim(),
        ...(locationDetails.trim()
          ? { meetingLocationDetail: locationDetails.trim() }
          : {}),
        ...(meetingReference
          ? {
              meetupLocationProvider: meetingReference.provider,
              meetupPlaceId: meetingReference.placeId,
            }
          : {}),
        scheduledAt: scheduled.toISOString(),
      })
    } else {
      const normalizedPrefix = postalPrefix.toUpperCase().replace(/\s/g, '')
      if (
        deliveryFee === null ||
        !method ||
        !city.trim() ||
        !/^[ABCEGHJKLMNPRSTVXY][0-9][ABCEGHJKLMNPRSTVWXYZ]$/.test(
          normalizedPrefix
        ) ||
        !Number.isSafeInteger(amount + deliveryFee)
      ) {
        setError(
          'Enter the Delivery fee, method and Canadian destination city/postal prefix.'
        )
        return false
      }
      setReviewTerms({
        ...common,
        fulfillment: 'delivery',
        deliveryFeeCents: deliveryFee,
        deliveryMethod: method,
        deliveryArea: {
          countryCode: 'CA',
          provinceCode: province,
          cityLabel: city.trim(),
          postalPrefix: normalizedPrefix,
        },
      })
    }
    setError('')
    return true
  }
  const send = async () => {
    if (!reviewTerms || lock.current) return
    lock.current = true
    setPending(true)
    setError('')
    try {
      await onSend(reviewTerms)
      onClose()
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : 'Unable to send Offer.'
      )
    } finally {
      lock.current = false
      setPending(false)
    }
  }
  const steps: WizardStep[] = [
    {
      title: editorTitle,
      description: 'Step 1 of 3 · Offer details and fulfillment.',
      content: (
        <fieldset className={styles.wizardStep}>
          <OfferSummary listing={listing} />
          <div className={styles.offerHeaderFields}>
            <label className={`${workspace.field} ${light.field}`}>
              Offer price (CA$)
              <Input appearance="light"
                inputMode="decimal"
                value={price}
                required={true}
                onChange={(event) => {
                  setPrice(event.target.value)
                  setError('')
                }}
              />
            </label>
            <fieldset className={styles.fulfillmentGroup}>
              <legend>Fulfillment</legend>
              <SegmentedControl
                ariaLabel="Fulfillment"
                value={mode === 'delivery' ? 'DELIVERY' : 'ON_CAMPUS'}
                items={[
                  { value: 'ON_CAMPUS', label: 'Meeting' },
                  { value: 'DELIVERY', label: 'Delivery' },
                ]}
                onChange={(value) => {
                  setMode(value === 'DELIVERY' ? 'delivery' : 'on_campus')
                  setError('')
                }}
                className={styles.fulfillmentSegment}
              />
            </fieldset>
          </div>
          {mode === 'on_campus' && (
            <div className={styles.exchangeFields}>
              <MeetingLocationInput
                label="Meetup location"
                inputAppearance="light"
                value={location}
                required={true}
                selected={meetingReference}
                onChange={(value) => {
                  setLocation(value)
                  setMeetingReference(null)
                }}
                onSelect={(place) =>
                  setMeetingReference(
                    place
                      ? { provider: 'google', placeId: place.placeId }
                      : null
                  )
                }
              />
              <label className={`${workspace.field} ${light.field}`}>
                <span>Location details (Optional)</span>
                <Input appearance="light"
                  type="text"
                  value={locationDetails}
                  maxLength={100}
                  placeholder="e.g. Main entrance, 1st floor, near the elevators"
                  onChange={(event) => setLocationDetails(event.target.value)}
                />
                <span>{locationDetails.length}/100</span>
              </label>
              <fieldset className={styles.scheduleGroups}>
                <OrderScheduleField
                  value={schedule}
                  now={new Date()}
                  timePickerVariant="offer"
                  offerTheme={offerTheme}
                  onChange={setSchedule}
                />
              </fieldset>
            </div>
          )}
          {mode === 'delivery' && (
            <div className={styles.deliveryFields}>
              <label className={`${workspace.field} ${light.field}`}>
                Delivery fee (CA$)
                <Input appearance="light"
                  inputMode="decimal"
                  value={fee}
                  required={true}
                  onChange={(event) => setFee(event.target.value)}
                />
              </label>
              <div className={`${workspace.field} ${light.field}`}>
                <span>Delivery method</span>
                <FilterInteraction
                  label="Delivery method"
                  appearance="select"
                  portalContainer={portalHost}
                  panelTheme="light"
                  triggerClassName={light.control}
                  value={method}
                  options={[
                    { value: 'seller_delivery', label: 'Seller delivery' },
                    { value: 'courier', label: 'Courier / shipping' },
                  ]}
                  isOpen={deliveryMethodOpen}
                  hasChevron={true}
                  onOpenChange={setDeliveryMethodOpen}
                  onChange={(value) =>
                    setMethod(value as 'seller_delivery' | 'courier')
                  }
                />
              </div>
              <div className={`${workspace.field} ${light.field}`}>
                <span>Province / territory</span>
                <FilterInteraction
                  label="Province or territory"
                  appearance="select"
                  portalContainer={portalHost}
                  panelTheme="light"
                  triggerClassName={light.control}
                  value={province}
                  options={[
                    'AB',
                    'BC',
                    'MB',
                    'NB',
                    'NL',
                    'NS',
                    'NT',
                    'NU',
                    'ON',
                    'PE',
                    'QC',
                    'SK',
                    'YT',
                  ].map((value) => ({ value, label: value }))}
                  isOpen={provinceOpen}
                  hasChevron={true}
                  onOpenChange={setProvinceOpen}
                  onChange={setProvince}
                />
              </div>
              <label className={`${workspace.field} ${light.field}`}>
                Destination city
                <Input appearance="light"
                  value={city}
                  maxLength={120}
                  required={true}
                  onChange={(event) => setCity(event.target.value)}
                />
              </label>
              <label className={`${workspace.field} ${light.field}`}>
                Postal prefix (first 3 characters)
                <Input appearance="light"
                  value={postalPrefix}
                  maxLength={3}
                  required={true}
                  placeholder="e.g. N6A"
                  onChange={(event) => setPostalPrefix(event.target.value)}
                />
              </label>
            </div>
          )}
          {error && <p role="alert">{error}</p>}
        </fieldset>
      ),
    },
    {
      title: 'Payment Method',
      description: 'Step 2 of 3 · Choose how you want to pay.',
      content: (
        <fieldset className={styles.wizardStep}>
          <OfferSummary listing={listing} />
          <fieldset className={styles.paymentGroup}>
            <legend>Choose how you want to pay</legend>
            <div className={wizard.payment}>
              <label>
                <span>
                  <img
                    className={styles.paymentIllustration}
                    src="/static/images/create-product/shop-payment-stripe.png"
                    alt=""
                    aria-hidden={true}
                    width={72}
                    height={72}
                  />
                  <span>
                    <strong>Pay by UU (recommended)</strong>
                    <p>Payment through Usual & Unusual.</p>
                  </span>
                </span>
                <input
                  type="radio"
                  name="offerPayment"
                  value="uu_pay"
                  checked={mode === 'delivery' || paymentMode === 'uu_pay'}
                  onChange={() => setPaymentMode('uu_pay')}
                />
              </label>
              {mode === 'on_campus' && (
                <>
                  <label>
                    <span>
                      <img
                        className={styles.paymentIllustration}
                        src="/static/images/create-product/shop-payment-interac.png"
                        alt=""
                        aria-hidden={true}
                        width={72}
                        height={72}
                      />
                      <span>
                        <strong>Interac e-Transfer</strong>
                        <p>
                          Arrange payment directly with the seller. No UU
                          payment protection.
                        </p>
                      </span>
                    </span>
                    <input
                      type="radio"
                      name="offerPayment"
                      value="interac_etransfer"
                      checked={
                        paymentMode === 'external' &&
                        externalMethod === 'interac_etransfer'
                      }
                      onChange={() => {
                        setExternalMethod('interac_etransfer')
                        setPaymentMode('external')
                      }}
                    />
                  </label>
                  <label>
                    <span>
                      <img
                        className={styles.paymentIllustration}
                        src="/static/images/create-product/shop-payment-cash.png"
                        alt=""
                        aria-hidden={true}
                        width={72}
                        height={72}
                      />
                      <span>
                        <strong>Cash on meetup</strong>
                        <p>
                          Pay in person after you agree. No UU payment
                          protection.
                        </p>
                      </span>
                    </span>
                    <input
                      type="radio"
                      name="offerPayment"
                      value="in_person"
                      checked={
                        paymentMode === 'external' &&
                        externalMethod === 'in_person'
                      }
                      onChange={() => {
                        setExternalMethod('in_person')
                        setPaymentMode('external')
                      }}
                    />
                  </label>
                </>
              )}
            </div>
            {mode === 'delivery' && (
              <p className={workspace.hint}>Delivery requires Pay by UU.</p>
            )}
          </fieldset>
          {error && <p role="alert">{error}</p>}
        </fieldset>
      ),
    },
    {
      title: 'Review Offer',
      description: 'Step 3 of 3 · Review and confirm.',
      content: reviewTerms && (
        <section className={styles.offerReview}>
          <OfferSummary listing={listing} />
          <OfferTermsSummary terms={reviewTerms} />
          <OfferEconomicsSummary
            terms={reviewTerms}
            buyer={buyer}
            askingPrice={initial?.askingPriceCents ?? askingPrice}
            accepted={false}
          />
          <p>
            Changed terms:{' '}
            {offerChangedFields(
              reviewTerms,
              original ?? {
                itemAmountCents: askingPrice,
                paymentMode: offerPaymentMode(
                  listing.live?.preferredPaymentMode
                ),
                fulfillment:
                  listing.live?.preferredFulfillment === 'DELIVERY'
                    ? 'delivery'
                    : 'on_campus',
              }
            ).join(' · ') || 'None'}
          </p>
          <p>
            Once sent, these terms cannot be edited. A revision creates a new
            Offer
            {initial?.senderId === viewerId
              ? ' and replaces your current Offer'
              : ''}
            .
          </p>
          {error && <p role="alert">{error}</p>}
        </section>
      ),
    },
  ]
  return (
    <>
      <FadingDialog
        className={`${styles.dialog} ${styles.wizardDialog}`}
        data-offer-editor="true"
        data-offer-theme={offerTheme}
        aria-label={editorTitle}
        onRequestClose={close}
        dismissOnBackdrop={false}
        focusAtTop={true}
      >
        <DialogCloseButton
          className={styles.modalClose}
          aria-label="Close offer editor"
          onClick={close}
          disabled={pending}
        />
        <div ref={setPortalHost} className={styles.offerPortalHost} />
        <MultiStepForm
          embedded={true}
          contentSizedDesktop={true}
          offerTheme={offerTheme}
          steps={steps}
          disabled={pending}
          onStepChange={() => setError('')}
          onContinue={async (step) => {
            if (step === 0 || step === 1) return buildReview()
            return true
          }}
          publishAction={
            <ShiningButton
              variant={shopOffer ? "green" : "purple"}
              desktopAppearance
              loading={pending}
              disabled={pending || !reviewTerms}
              onClick={() => void send()}
            >
              {action}
            </ShiningButton>
          }
        />
      </FadingDialog>
    </>
  )
}
