import { ArrowRight } from 'lucide-react'
import ShiningButton from '@/components/animata/button/shining-button'
import { useId, useRef, useState } from 'react'
import { MeetingLocationInput } from '@/components/listings/meeting-location-input'

import success from '@/components/listings/create-success.module.css'
import { StatefulButton } from '@/components/velora/stateful-button'
import { deliveryContactError } from '@/lib/delivery-destination'
import type { DeliveryAddress } from '@/lib/order-flow-api'

import workspace from '../listings/listing-workspace.module.css'

import handoff from './handoff-credential.module.css'
import detail from './order-detail-preview.module.css'

export function DeliveryAddressForm({
  initial,
  area,
  onDirty,
  onSave,
  disabled,
}: {
  initial: DeliveryAddress | null
  area: {
    countryCode: 'CA'
    provinceCode: string
    cityLabel: string
    postalPrefix: string
  }
  onDirty: (value: boolean) => void
  onSave: (address: DeliveryAddress, placeId: string) => Promise<void>
  disabled?: boolean
}) {
  const form = useRef<HTMLFormElement>(null)
  const [address, setAddress] = useState<DeliveryAddress>(
    initial || {
      country_code: area.countryCode,
      province_code: area.provinceCode,
      city: area.cityLabel,
      street: '',
      unit: '',
      postal_code: '',
    }
  )
  const [placeId, setPlaceId] = useState('')
  const fields: Array<[keyof DeliveryAddress, string, number, boolean]> = [
    ['recipient_name', 'Recipient name', 120, true],
    ['phone', 'Phone (optional)', 40, false],
    ['unit', 'Unit (optional)', 80, false],
    ['city', 'City', 120, true],
    ['province_code', 'Province / territory', 2, true],
    ['postal_code', 'Postal code', 7, true],
    ['instructions', 'Delivery instructions (optional)', 1000, false],
  ]
  return (
    <form
      ref={form}
      className={workspace.form}
      aria-label="Private delivery address"
      onSubmit={(e) => e.preventDefault()}
    >
      <p className={workspace.hint}>
        The address must match {area.cityLabel}, {area.provinceCode} ·{' '}
        {area.postalPrefix}. The Seller can see it only after payment is
        confirmed.
      </p>
      <fieldset className={detail.formGrid} disabled={disabled}>
        <MeetingLocationInput purpose="delivery" label="Street address" value={address.street} selected={placeId ? {provider:'google',placeId} : null} disabled={disabled} required={true}
          onChange={value=>{setPlaceId('');setAddress(prev=>({...prev,street:value}));onDirty(true)}}
          onSelect={place=>{if(!place?.deliveryAddress){setPlaceId('');return}const a=place.deliveryAddress;setPlaceId(place.placeId);setAddress(prev=>({...prev,street:a.street,city:a.city,province_code:a.provinceCode,postal_code:a.postalCode,country_code:a.countryCode}));onDirty(true)}} />
        {fields.map(([key, label, maxLength, required]) => (
          <label key={key} className={workspace.field}>
            {label}
            <input
              required={required}
              maxLength={maxLength}
              readOnly={['city', 'province_code', 'postal_code'].includes(key)}
              value={address[key] || ''}
              onChange={(e) => {
                setAddress({ ...address, [key]: e.target.value })
                onDirty(true)
              }}
            />
          </label>
        ))}
      </fieldset>
      <StatefulButton
        disabled={disabled || !placeId || !!deliveryContactError(address.recipient_name ?? '', address.phone ?? '', address.instructions ?? '')}
        className={success.createButton}
        type="submit"
        onClick={(event) => {
          event.preventDefault()
          if (!form.current?.reportValidity() || !placeId || deliveryContactError(address.recipient_name ?? '', address.phone ?? '', address.instructions ?? '')) return undefined
          return onSave(address, placeId).then(() => onDirty(false))
        }}
      >
        Save address
      </StatefulButton>
    </form>
  )
}

export function SellerHandoffForm({
  onVerify,
  disabled,
  exchangeStyle = false,
}: {
  onVerify: (code: string) => Promise<void>
  disabled?: boolean
  exchangeStyle?: boolean
}) {
  const [code, setCode] = useState('')
  const [verifying, setVerifying] = useState(false)
  const codeId = useId()
  const form = useRef<HTMLFormElement>(null)
  return (
    <form
      ref={form}
      className={`${workspace.form} ${handoff.verifyForm}`}
      aria-label="Handoff verification"
      onSubmit={(e) => e.preventDefault()}
    >
      <label
        className={`${workspace.field} ${handoff.verifyLabel}`}
        htmlFor={codeId}
      >
        Buyer handoff code
      </label>
      <div className={handoff.verifyRow}>
        <div className={workspace.field}>
          <input
            id={codeId}
            required={true}
            disabled={disabled}
            inputMode="numeric"
            autoComplete="off"
            pattern="[0-9]{6}"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        </div>
        <span className={handoff.forwardAction}>
          {exchangeStyle ? (
            <ShiningButton
              variant="purple"
              showArrow={false}
              loading={verifying}
              disabled={disabled || verifying}
              onClick={() => {
                if (!form.current?.reportValidity() || verifying) return
                setVerifying(true)
                void onVerify(code)
                  .catch(() => {})
                  .finally(() => setVerifying(false))
              }}
            >
              {verifying ? 'Verifying…' : 'Verify handoff'}
            </ShiningButton>
          ) : (
            <StatefulButton
              disabled={disabled}
              className={success.createButton}
              type="submit"
              onClick={(event) => {
                event.preventDefault()
                return form.current?.reportValidity() ? onVerify(code) : undefined
              }}
            >
              <span className={handoff.forwardLabel}>
                Verify handoff <ArrowRight size={16} aria-hidden={true} />
              </span>
            </StatefulButton>
          )}
        </span>
      </div>
      <p className={workspace.hint}>
        Verify the Buyer-held credential at handoff. Verification is performed
        by the server.
      </p>
    </form>
  )
}

export function CourierShipmentForm({
  onShip,
  disabled,
}: {
  onShip: (carrier: string, tracking: string) => Promise<void>
  disabled?: boolean
}) {
  const [carrier, setCarrier] = useState('')
  const [tracking, setTracking] = useState('')
  const form = useRef<HTMLFormElement>(null)
  return (
    <form
      ref={form}
      className={workspace.form}
      aria-label="Courier shipment"
      onSubmit={(e) => e.preventDefault()}
    >
      <fieldset className={detail.formGrid} disabled={disabled}>
        <label className={workspace.field}>
          Carrier
          <input
            required={true}
            maxLength={120}
            value={carrier}
            onChange={(e) => setCarrier(e.target.value)}
          />
        </label>
        <label className={workspace.field}>
          Tracking reference
          <input
            required={true}
            maxLength={200}
            value={tracking}
            onChange={(e) => setTracking(e.target.value)}
          />
        </label>
      </fieldset>
      <StatefulButton
        disabled={disabled}
        className={success.createButton}
        type="submit"
        onClick={(event) => {
          event.preventDefault()
          return form.current?.reportValidity()
            ? onShip(carrier, tracking)
            : undefined
        }}
      >
        Confirm Shipped
      </StatefulButton>
      <p className={workspace.hint}>
        Shipment is not proof of receipt. Protection starts after trusted
        delivery or Buyer confirmation.
      </p>
    </form>
  )
}
