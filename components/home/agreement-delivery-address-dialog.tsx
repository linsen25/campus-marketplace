import { useState } from 'react'
import { MapPin, X } from 'lucide-react'
import { Input } from '@/components/@ui/input/input'
import ShiningButton from '@/components/animata/button/shining-button'
import { MeetingLocationInput } from '@/components/listings/meeting-location-input'
import { FadingDialog } from '@/components/ui/fading-dialog'
import { saveOfferDeliveryAddress } from '@/lib/offers-api'
import { destinationPostalPrefix } from '@/lib/offer-delivery-area'
import { deliveryContactError } from '@/lib/delivery-destination'
import type { VerifiedDeliveryAddress } from '@/lib/delivery-destination'
import type { Offer } from '@/types/offer'
import css from './shared-agreement.module.css'
export function AgreementDeliveryAddressDialog({offer, variant, onClose}: {offer: Offer; variant: 'green'|'purple'; onClose:()=>void}) {
  const [query,setQuery]=useState('')
  const [selection,setSelection]=useState<(VerifiedDeliveryAddress & {placeId:string})|null>(null)
  const [unit,setUnit]=useState('')
  const [recipientName,setRecipientName]=useState('')
  const [phone,setPhone]=useState('')
  const [instructions,setInstructions]=useState('')
  const contactError=deliveryContactError(recipientName,phone,instructions)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const area=offer.terms.fulfillment==='delivery' ? offer.terms.deliveryArea : undefined
  const matches=!!selection && !!area && selection.provinceCode===area.provinceCode && selection.city.trim().toLowerCase()===area.cityLabel.trim().toLowerCase() && destinationPostalPrefix(selection.postalCode)===area.postalPrefix
  return <FadingDialog className={css.dialog} aria-label="Delivery address" focusAtTop dismissOnBackdrop={false} onRequestClose={()=>!busy&&onClose()}>
    <div className={css.dialogBody} data-channel={variant==='green'?'shop':'resale'}>
      <header className={css.header}><span className={css.symbol}><MapPin size={24}/></span><div><h3>Delivery address</h3><p>Private to the Buyer before payment</p></div><button type="button" className={css.icon} aria-label="Back to Agreement" disabled={busy} onClick={onClose}><X size={20}/></button></header>
      {area && <p className={css.muted}>Agreed area: {area.cityLabel}, {area.provinceCode} · {area.postalPrefix}</p>}
      <MeetingLocationInput purpose="delivery" inputAppearance="light" label="Destination" value={query} disabled={busy} selected={selection?{provider:'google',placeId:selection.placeId}:null} onChange={v=>{setQuery(v);setSelection(null);setError('')}} onSelect={p=>{if(p?.deliveryAddress){setSelection({...p.deliveryAddress,placeId:p.placeId});setQuery(p.deliveryAddress.street)}else setSelection(null)}}/>
      <div className={css.verifiedAddressCompact}>
        <label>Postal code<Input appearance="light" value={selection?.postalCode ?? ''} readOnly={true}/></label>
        <label>Province / territory<Input appearance="light" value={selection?.provinceCode ?? ''} readOnly={true}/></label>
        <label>City<Input appearance="light" value={selection?.city ?? ''} readOnly={true}/></label>
        <label>Unit (Optional)<Input appearance="light" maxLength={80} value={unit} disabled={busy} onChange={e=>setUnit(e.target.value)}/></label>
      </div>
      <label>Recipient name<Input appearance="light" required={true} autoComplete="name" maxLength={120} value={recipientName} disabled={busy} onChange={e=>setRecipientName(e.target.value)}/></label>
      <label>Phone (Optional)<Input appearance="light" type="tel" autoComplete="tel" maxLength={40} value={phone} disabled={busy} onChange={e=>setPhone(e.target.value)}/></label>
      <label>Delivery instructions (Optional)<Input appearance="light" maxLength={1000} value={instructions} disabled={busy} onChange={e=>setInstructions(e.target.value)}/></label>
      {selection && !matches && <p role="alert">This address is outside the agreed delivery area. Revise the Offer if the area needs to change.</p>}
      {error && <p role="alert">{error}</p>}
      <ShiningButton variant={variant} widthMode="full" loading={busy} disabled={!matches||!!contactError||busy} onClick={async()=>{if(!selection||busy||!matches||contactError)return;setBusy(true);setError('');try{await saveOfferDeliveryAddress(offer.id,{placeId:selection.placeId,unit:unit.trim(),recipientName:recipientName.trim(),phone:phone.trim(),instructions:instructions.trim()});onClose()}catch(e){setError(e instanceof Error?e.message:'Unable to save address.')}finally{setBusy(false)}}}>Save and return to Agreement</ShiningButton>
      <button type="button" className={css.view} disabled={busy} onClick={onClose}>Back to Agreement</button>
    </div>
  </FadingDialog>
}
