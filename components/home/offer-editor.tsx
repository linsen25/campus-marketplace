'use client'

import { useEffect, useRef, useState } from 'react'
import { X, Trash2 } from 'lucide-react'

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
import { destinationPostalPrefix } from '@/lib/offer-delivery-area'
import { deliveryContactError, fullCanadianPostalCode } from '@/lib/delivery-destination'
import type { DeliverySelection, VerifiedDeliveryAddress } from '@/lib/delivery-destination'
import { getOwnOfferDeliveryAddress } from '@/lib/offers-api'
import { calendarPickerDate, calendarPickerValue, deliveryDateError, torontoCalendarDay } from '@/lib/offer-delivery-dates'
import { offerChangedFields, offerListingBaseline } from '@/lib/offer-changes'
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
  onSend: (terms: OfferTerms, deliverySelection?: DeliverySelection) => Promise<void>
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
      : listing.live?.meetingLocationDetail ?? ''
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
    original?.fulfillment === 'delivery' ? original.deliveryMethod : listing.live?.preferredDeliveryMethod ?? ''
  )
  // Preview only: use integer cents, exactly as the submitted Offer does.
  const previewItem = parseOfferAmount(price, true)
  const previewDeliveryFee = parseOfferAmount(fee, true)
  const deliverySubtotal = previewItem !== null && previewDeliveryFee !== null && Number.isSafeInteger(previewItem + previewDeliveryFee)
    ? previewItem + previewDeliveryFee
    : null
  const [portalHost, setPortalHost] = useState<HTMLDivElement | null>(null)
  const [deliveryMethodOpen, setDeliveryMethodOpen] = useState(false)
  const [provinceOpen, setProvinceOpen] = useState(false)
  const [note] = useState(original?.note ?? '')
  const originalArea =
    original?.fulfillment === 'delivery' ? original.deliveryArea : !original ? listing.live?.preferredDeliveryArea ?? undefined : undefined
  const [province, setProvince] = useState(originalArea?.provinceCode ?? 'ON')
  const [city, setCity] = useState(originalArea?.cityLabel ?? '')
  const [postalPrefix, setPostalPrefix] = useState(
    originalArea?.postalPrefix ?? ''
  )
  // Private address is transmitted only through the dedicated authenticated input. Never serialize into OfferTerms.
  const [destinationQuery, setDestinationQuery] = useState('')
  const [destination, setDestination] = useState<(VerifiedDeliveryAddress & { placeId: string }) | null>(null)
  const [unit, setUnit] = useState('')
  const [recipientName, setRecipientName] = useState('')
  const [phone, setPhone] = useState('')
  const [instructions, setInstructions] = useState('')
  const [dispatchDate, setDispatchDate] = useState(original?.fulfillment === 'delivery' ? original.dispatchDate ?? '' : '')
  const [estimatedArrivalDate, setEstimatedArrivalDate] = useState(original?.fulfillment === 'delivery' ? original.estimatedArrivalDate ?? '' : '')
  const addressTouched = useRef(false)
  const sourceOfferId = (reference ?? initial)?.id
  useEffect(() => {
    if (!buyer || !sourceOfferId || original?.fulfillment !== 'delivery') return undefined
    let current = true
    void getOwnOfferDeliveryAddress(sourceOfferId).then(value => {
      if (!current || addressTouched.current || !value) return
      setDestination(value)
      setDestinationQuery(value.street)
      setUnit(value.unit)
      setRecipientName(value.recipientName)
      setPhone(value.phone)
      setInstructions(value.instructions)
      setProvince(value.provinceCode)
      setCity(value.city)
      setPostalPrefix(value.postalCode)
    }).catch(() => { /* No inferred address: a fresh selection is required if retrieval fails. */ })
    return () => { current = false }
  }, [buyer, sourceOfferId, original?.fulfillment])
  const [paymentMode, setPaymentMode] = useState<'external' | 'uu_pay'>(
    original
      ? original.paymentMode ?? 'uu_pay'
      : listing.live?.preferredFulfillment === 'DELIVERY' ? 'uu_pay' : offerPaymentMode(listing.live?.preferredPaymentMode)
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
  const [closeMenuOpen, setCloseMenuOpen] = useState(false)
  const closeMenuHost = useRef<HTMLDivElement>(null)
  const cancelClose = () => {
    setCloseMenuOpen(false)
    closeMenuHost.current?.querySelector<HTMLButtonElement>('button')?.focus()
  }
  const close = () => {
    if (pending || lock.current) return
    if (closeMenuOpen) cancelClose()
    else setCloseMenuOpen(true)
  }
  const discard = () => {
    if (pending || lock.current) return
    onClose()
  }
  useEffect(() => {
    if (!closeMenuOpen || pending) return
    const host = closeMenuHost.current
    if (!host) return
    host.querySelector<HTMLButtonElement>('[data-offer-leave-cancel]')?.focus()
    const pointer = (event: PointerEvent) => {
      if (!lock.current && event.target instanceof Node && !host.contains(event.target)) setCloseMenuOpen(false)
    }
    document.addEventListener('pointerdown', pointer, true)
    return () => document.removeEventListener('pointerdown', pointer, true)
  }, [closeMenuOpen, pending])
  const shopOffer = (listing.provenance?.channel ?? listing.live?.listingChannel) === 'shop'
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
      if (!location.trim() || !meetingReference || !valid.valid || !scheduled) {
        setError(
          !location.trim() || !meetingReference
            ? 'Choose a public meetup location from Google Places.'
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
      if (buyer && (!destination || destinationQuery !== destination.street || !fullCanadianPostalCode(destination.postalCode))) {
        setError('Choose a complete Canadian street address from the Google Places suggestions.')
        return false
      }
      const contactError = buyer ? deliveryContactError(recipientName, phone, instructions) : ''
      if (contactError) { setError(contactError); return false }
      const dateError = deliveryDateError(dispatchDate, estimatedArrivalDate)
      if (dateError) { setError(dateError); return false }
      const destinationArea = buyer && destination
        ? { city: destination.city, province: destination.provinceCode, postal: destination.postalCode }
        : { city, province, postal: postalPrefix }
      const normalizedPrefix = destinationPostalPrefix(destinationArea.postal)
      if (deliveryFee === null || !Number.isSafeInteger(amount + deliveryFee)) {
        setError('Enter a valid non-negative delivery fee with up to two decimal places.')
        return false
      }
      if (!method) {
        setError('Choose a delivery method.')
        return false
      }
      if (!destinationArea.city.trim() || destinationArea.city.trim().length > 120 || /[\u0000-\u001f\u007f]/.test(destinationArea.city.trim())) {
        setError('Enter a valid destination city.')
        return false
      }
      if (!normalizedPrefix) {
        setError('Enter a Canadian postal code such as N6A 3K7, or its first three characters (N6A).')
        return false
      }
      setReviewTerms({
        ...common,
        fulfillment: 'delivery',
        deliveryFeeCents: deliveryFee,
        deliveryMethod: method,
        dispatchDate,
        estimatedArrivalDate,
        deliveryArea: {
          countryCode: 'CA',
          provinceCode: destinationArea.province,
          cityLabel: destinationArea.city.trim(),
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
      await onSend(reviewTerms, reviewTerms.fulfillment === 'delivery' && buyer && destination ? { placeId: destination.placeId, unit: unit.trim(), recipientName: recipientName.trim(), phone: phone.trim(), instructions: instructions.trim() } : undefined)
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
                onSelect={(place) => {
                  const label = place?.displayName || place?.formattedAddress || ''
                  if (place && label && label.length <= 120) {
                    setLocation(label)
                    setMeetingReference({ provider: 'google', placeId: place.placeId })
                  } else setMeetingReference(null)
                }}
              />
              <label className={`${workspace.field} ${light.field}`}>
                <span>Destination detail (Optional)</span>
                <span className={styles.locationDetailControl}>
                  <Input appearance="light"
                    type="text"
                    value={locationDetails}
                    maxLength={100}
                    placeholder="e.g. Main entrance, 1st floor, near the elevators"
                    onChange={(event) => setLocationDetails(event.target.value)}
                  />
                  <span className={styles.locationDetailCount} aria-hidden="true">{locationDetails.length}/100</span>
                </span>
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
                  onChange={(event) => {
                    setFee(event.target.value)
                    setError('')
                  }}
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
              <div className={styles.deliveryFeePreview}>
                <p>Enter the agreed delivery fee. CA$0.00 means free delivery.{method === 'courier' ? ' Courier rates are entered manually.' : ''}</p>
                <p aria-live="polite" aria-atomic={true}>
                  Item + delivery: <strong>{deliverySubtotal === null ? '—' : offerAmount(deliverySubtotal)}</strong>
                  <span> (before transaction fees)</span>
                </p>
              </div>
              {!method && <p className={styles.deliveryPrivacyHint}>No delivery method was recorded for this offer or product. Choose a method to continue.</p>}
              <div className={styles.deliveryDateField}>
                <OrderScheduleField dateOnly dateLabel="Dispatch date" timePickerVariant="offer" offerTheme={offerTheme}
                  now={calendarPickerDate(torontoCalendarDay())!}
                  value={{ mode: 'scheduled', date: calendarPickerDate(dispatchDate), time: '' }}
                  onChange={value => { const next = calendarPickerValue(value.date); setDispatchDate(next); if (estimatedArrivalDate && estimatedArrivalDate < next) setEstimatedArrivalDate(''); setError('') }} />
              </div>
              <div className={styles.deliveryDateField}>
                <OrderScheduleField dateOnly dateLabel="Estimated arrival date" timePickerVariant="offer" offerTheme={offerTheme}
                  now={calendarPickerDate(torontoCalendarDay())!} minimumDate={calendarPickerDate(dispatchDate)}
                  value={{ mode: 'scheduled', date: calendarPickerDate(estimatedArrivalDate), time: '' }}
                  onChange={value => { setEstimatedArrivalDate(calendarPickerValue(value.date)); setError('') }} />
              </div>
              <fieldset className={styles.deliveryAddressGroup} data-delivery-role={buyer ? 'buyer' : 'seller'}>
                <legend>{buyer ? 'Your delivery address' : 'Delivery destination area'}</legend>
                <p className={styles.deliveryAddressIntro}>
                  {buyer ? 'Private to you before payment. Choose your exact address and check the verified address details below.' : 'Propose the delivery area. The Buyer will provide the exact private street address before Agreement completion.'}
                </p>
                {buyer ? <>
                    {!original && listing.live?.preferredDeliveryArea && <p className={styles.deliveryAddressIntro}>Suggested area: {listing.live.preferredDeliveryArea.cityLabel}, {listing.live.preferredDeliveryArea.provinceCode} · {listing.live.preferredDeliveryArea.postalPrefix}. Choose your own verified address.</p>}
                    <div className={styles.destinationSearch}>
                      <MeetingLocationInput
                        label="Destination"
                        purpose="delivery"
                        inputAppearance="light"
                        required={true}
                        value={destinationQuery}
                        selected={destination ? {provider: 'google', placeId: destination.placeId} : null}
                        onChange={(value) => {
                          addressTouched.current = true
                          setDestinationQuery(value)
                          setDestination(null)
                          setError('')
                        }}
                        onSelect={(place) => {
                          if (!place?.deliveryAddress) { setDestination(null); return }
                          addressTouched.current = true
                          const address = place.deliveryAddress
                          setDestination({ ...address, placeId: place.placeId })
                          setDestinationQuery(address.street)
                          setProvince(address.provinceCode)
                          setCity(address.city)
                          setPostalPrefix(address.postalCode)
                          setError('')
                        }}
                        helper={destination ? 'Verified Google street address.' : 'Select an exact Canadian street address from the suggestions.'}
                      />
                    </div>
                  <label className={`${workspace.field} ${light.field}`}>
                    Destination postal code
                    <Input appearance="light" value={destination?.postalCode ?? ''} readOnly={true} placeholder="e.g. N6A 3K7" />
                  </label>
                  <label className={`${workspace.field} ${light.field}`}>
                    Province / territory
                    <Input appearance="light" value={destination?.provinceCode ?? ''} readOnly={true} placeholder="—" />
                  </label>
                  <label className={`${workspace.field} ${light.field}`}>
                    Destination city
                    <Input appearance="light" value={destination?.city ?? ''} readOnly={true} placeholder="—" />
                  </label>
                  <label className={`${workspace.field} ${light.field}`}>
                    Unit (Optional)
                    <Input appearance="light" value={unit} maxLength={80} onChange={event => { addressTouched.current = true; setUnit(event.target.value) }} />
                  </label>
                  <label className={`${workspace.field} ${light.field}`}>
                    Recipient name
                    <Input appearance="light" required={true} autoComplete="name" maxLength={120} value={recipientName} onChange={e => { addressTouched.current = true; setRecipientName(e.target.value) }} />
                  </label>
                  <label className={`${workspace.field} ${light.field}`}>
                    Phone (Optional)
                    <Input appearance="light" type="tel" autoComplete="tel" maxLength={40} value={phone} onChange={e => { addressTouched.current = true; setPhone(e.target.value) }} />
                  </label>
                  <label className={`${workspace.field} ${light.field} ${styles.privateInstructions}`}>
                    Delivery instructions (Optional)
                    <Input appearance="light" maxLength={1000} value={instructions} placeholder="e.g. Leave with concierge" onChange={e => { addressTouched.current = true; setInstructions(e.target.value) }} />
                  </label>
                </> : <>
                  <label className={`${workspace.field} ${light.field}`}>
                    Destination city
                    <Input appearance="light" value={city} maxLength={120} required={true} placeholder="e.g. London" onChange={event => setCity(event.target.value)} />
                  </label>
                  <div className={`${workspace.field} ${light.field}`}>
                    <span>Province / territory</span>
                    <FilterInteraction
                      label="Province or territory"
                      appearance="select"
                      portalContainer={portalHost}
                      panelTheme="light"
                      triggerClassName={light.control}
                      value={province}
                      options={['AB', 'BC', 'MB', 'NB', 'NL', 'NS', 'NT', 'NU', 'ON', 'PE', 'QC', 'SK', 'YT'].map(value => ({ value, label: value }))}
                      isOpen={provinceOpen}
                      hasChevron={true}
                      onOpenChange={setProvinceOpen}
                      onChange={setProvince}
                    />
                  </div>
                  <label className={`${workspace.field} ${light.field}`}>
                    Destination postal code or area
                    <Input appearance="light" value={postalPrefix} maxLength={7} autoComplete="off" required={true} placeholder="e.g. N6A or N6A 3K7" onChange={event => setPostalPrefix(event.target.value.toUpperCase())} />
                  </label>
                </>}
                <p className={styles.deliveryPrivacyHint}>{buyer ? 'Only city, province and the first three postal characters are shared in the Offer. The full address is saved privately for checkout; the Seller receives it only after confirmed payment.' : 'Only city, province and the first three postal characters are saved in the Offer, even if you enter a full postal code. No private address is shown here.'}</p>
              </fieldset>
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
          {buyer && reviewTerms.fulfillment === 'delivery' && destination && (
            <section className={styles.privateDeliveryReview} aria-label="Your private delivery address">
              <strong>Your private delivery address</strong>
              <p>{recipientName.trim()}</p>
              <p>{destination.street}{unit.trim() ? `, Unit ${unit.trim()}` : ''}</p>
              {phone.trim() && <p>{phone.trim()}</p>}
              {instructions.trim() && <p>{instructions.trim()}</p>}
              <p>{destination.city}, {destination.provinceCode} {destination.postalCode}</p>
              <p className={styles.deliveryPrivacyHint}>Only visible to you here. The Seller receives the address after confirmed payment.</p>
            </section>
          )}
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
              original ?? offerListingBaseline(listing.live, askingPrice)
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
        <div ref={closeMenuHost} className={styles.offerCloseAnchor}>
          <DialogCloseButton
            className={styles.modalClose}
            aria-label="Close offer editor"
            aria-expanded={closeMenuOpen}
            onClick={close}
            disabled={pending}
          />
          {closeMenuOpen && !pending && (
            <div className={styles.offerCloseMenu} role="group" aria-label="Discard Offer draft?">
              <button type="button" className={styles.offerCloseCancel} data-offer-leave-cancel onClick={cancelClose}>
                <X size={18} aria-hidden="true" /><span>Cancel</span>
              </button>
              <button type="button" className={styles.offerCloseDiscard} onClick={discard}>
                <Trash2 size={18} aria-hidden="true" /><span>Discard</span>
              </button>
            </div>
          )}
        </div>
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
