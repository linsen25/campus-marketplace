import { CheckCircle2, Clock3, CreditCard, FileCheck2, Handshake, Landmark, Mail, MapPin, Printer, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import ShiningButton from '@/components/animata/button/shining-button'
import { FadingDialog } from '@/components/ui/fading-dialog'
import { ListingMedia } from '@/components/listings/listing-media'
import { offerAmount } from '@/lib/offer-amount'
import { getOwnOfferDeliveryAddress } from '@/lib/offers-api'
import type { StoredDeliverySelection } from '@/lib/delivery-destination'
import { offerPaymentLabel } from '@/lib/offer-payment-method'
import { openAgreementPrint } from '@/lib/order-agreement-print'
import { readOrderFlow } from '@/lib/order-flow-api'
import { getOrders } from '@/lib/orders-api'
import type { ChatListing } from '@/types/conversation'
import type { Agreement, Offer } from '@/types/offer'
import type { FormalOrder } from '@/types/order'
import { OfferEconomicsSummary, OfferTermsSummary } from './offer-ui'
import { AgreementSetupDialog } from './agreement-setup-dialog'
import { AgreementDeliveryAddressDialog } from './agreement-delivery-address-dialog'
import type { AgreementSetup } from './agreement-setup-dialog'
import css from './shared-agreement.module.css'

function Confirmation({ buyer, seller, viewerBuyer }: { buyer?: string | null; seller?: string | null; viewerBuyer?: boolean }) {
  return <div className={css.confirmations}>
    {([{ role: 'Buyer', at: buyer, self: viewerBuyer === true }, { role: 'Seller', at: seller, self: viewerBuyer === false }]).map(({role,at,self}) => <div key={role} className={css.statusRow}>
      <span>{role}{self ? ' (You)' : ''}</span><span className={at ? css.ready : css.muted}>{at ? <CheckCircle2 size={18}/> : <Clock3 size={18}/>} {at ? 'Confirmed' : 'Pending'}</span>
    </div>)}
  </div>
}
function Title({ confirmed, close, print }: { confirmed: boolean; close?: () => void; print?: () => void }) {
  const Icon = confirmed ? FileCheck2 : Handshake
  return <header className={css.header}><span className={css.symbol}><Icon size={24}/></span><div><h3>Agreement</h3><p>{confirmed ? 'Confirmed by both participants' : 'Complete together'}</p></div>{print && <button type="button" aria-label="Print Agreement" className={css.icon} onClick={print}><Printer size={20}/></button>}{close && <button type="button" aria-label="Close Agreement" className={css.icon} onClick={close}><X size={20}/></button>}</header>
}
function Product({ title, images, amount, summary }: { title: string; images: string[]; amount: number; summary: string }) {
  return <div className={css.product}><div className={css.photo}>{images.length ? <ListingMedia images={images.slice(0,1)} alt={title}/> : <span>No photo</span>}</div><div><strong>{title}</strong><p>{summary}</p></div><strong className={css.price}>{offerAmount(amount)}</strong></div>
}
const paymentMethod = (offer: Offer) => offer.terms.paymentMode !== 'external' ? 'uu' : offer.terms.paymentMethod === 'interac_etransfer' ? 'interac' : offer.terms.paymentMethod === 'in_person' ? 'cash' : 'unknown'
export function PendingAgreementCard({ offer, listing, viewerId, onOpen }: { offer: Offer; listing: ChatListing; viewerId: string; onOpen: () => void }) {
  const state = offer.sharedAgreement
  if (!state) return null
  return <article className={css.card} data-agreement-state="pending" data-channel={listing.provenance?.channel ?? listing.live?.listingChannel}>
    <Title confirmed={false}/><p className={css.muted}>Review the offer, complete payment requirements and confirm your agreement.</p>
    <Confirmation buyer={state.buyerConfirmedAt} seller={state.sellerConfirmedAt} viewerBuyer={viewerId === offer.buyerId}/>
    <ShiningButton variant={(listing.provenance?.channel ?? listing.live?.listingChannel) === 'shop' ? 'green' : 'purple'} widthMode="full" onClick={onOpen}>Complete Agreement</ShiningButton>
  </article>
}
/** Only mounted for the authenticated Buyer of this exact active Offer.
 * The API independently enforces Buyer identity and the current terms digest.
 * Never put this address in the shared Offer, Agreement, print or seller view.
 */
function BuyerAddressPreview({ offerId, variant }: { offerId: string; variant: 'green' | 'purple' }) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{ address: StoredDeliverySelection | null; failed: boolean } | null>(null)
  useEffect(() => {
    let current = true
    setResult(null)
    void getOwnOfferDeliveryAddress(offerId).then(address => {
      if (current) setResult({ address, failed: false })
    }).catch(() => {
      if (current) setResult({ address: null, failed: true })
    })
    return () => { current = false }
  }, [offerId, attempt])
  if (!result) return <p className={css.muted} role="status">Loading your private address…</p>
  if (!result.address) return <div className={css.addressFallback}>
    <p role="alert">{result.failed ? 'Unable to load your private address.' : 'The saved address could not be found. Refresh the Agreement.'}</p>
    <ShiningButton variant={variant} size="compact" showArrow={false} onClick={() => { setResult(null); setAttempt(value => value + 1) }}>Retry</ShiningButton>
  </div>
  const address = result.address
  return <div className={css.addressPreview}>
    <dl>
      <dt>Destination</dt><dd>{address.street}</dd>
      <dt>Postal code</dt><dd>{address.postalCode}</dd>
      <dt>Province / territory</dt><dd>{address.provinceCode}</dd>
      <dt>City</dt><dd>{address.city}</dd>
      {address.unit && <><dt>Unit</dt><dd>{address.unit}</dd></>}
      <dt>Recipient name</dt><dd>{address.recipientName}</dd>
      {address.phone && <><dt>Phone</dt><dd>{address.phone}</dd></>}
      {address.instructions && <><dt>Delivery instructions</dt><dd>{address.instructions}</dd></>}
    </dl>
    <p className={css.muted}>Private to you before payment. The seller sees only the agreed area and readiness.</p>
  </div>
}
function AgreementDeliveryArea({ terms }: { terms: Offer['terms'] }) {
  if (terms.fulfillment !== 'delivery' || !terms.deliveryArea) return null
  const area = terms.deliveryArea
  return <dl><dt>City</dt><dd>{area.cityLabel}</dd><dt>Province / territory</dt><dd>{area.provinceCode}</dd><dt>Postal area</dt><dd>{area.postalPrefix}</dd></dl>
}
export function SharedAgreementDialog({ offer, listing, viewerId, loading, onClose, onConfirm, onRefresh }: {
  offer: Offer; listing: ChatListing; viewerId: string; loading: boolean
  onClose: () => void; onConfirm: (offer: Offer, command: string) => Promise<void>; onRefresh: () => Promise<void>
}) {
  const [setup,setSetup] = useState<AgreementSetup | 'delivery_address' | null>(null)
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const lock = useRef(false)
  const command = useRef<string>()
  const state = offer.sharedAgreement
  const buyer = viewerId === offer.buyerId
  const own = buyer ? state?.buyerConfirmedAt : state?.sellerConfirmedAt
  const delivery = offer.terms.fulfillment === 'delivery'
  const addressReady = !delivery || state?.deliveryAddressReady === true
  const ready = buyer ? state?.buyerReady && addressReady : state?.sellerReady
  const allReady = Boolean(state?.buyerReady && state?.sellerReady && addressReady)
  const both = Boolean(state?.buyerConfirmedAt && state?.sellerConfirmedAt)
  const valid = offer.status === 'Active' && !!state && !state.blockReason
  const variant = (listing.provenance?.channel ?? listing.live?.listingChannel) === 'shop' ? 'green' : 'purple'
  const method = paymentMethod(offer)
  const rows = method === 'uu' ? [{ kind: 'payment_method' as const, owner: 'buyer', label: 'Buyer payment method', ok: state?.buyerReady, icon: CreditCard },{ kind: 'payout_account' as const, owner: 'seller', label: 'Seller payout account', ok: state?.sellerReady, icon: Landmark }] : method === 'interac' ? [{kind:'interac' as const, owner:'seller',label:'Interac receiving email',ok:state?.sellerReady,icon:Mail}] : []
  const back = () => { setSetup(null); void onRefresh() }
  if (setup === 'delivery_address') return <AgreementDeliveryAddressDialog offer={offer} variant={variant} onClose={back}/>
  if (setup) return <AgreementSetupDialog kind={setup} userId={viewerId} onClose={back}/>
  return <FadingDialog className={css.dialog} aria-label="Agreement" onRequestClose={() => !busy && onClose()} focusAtTop dismissOnBackdrop={false}>
    <div className={css.dialogBody} data-channel={listing.provenance?.channel ?? listing.live?.listingChannel}>
      <Title confirmed={false} close={() => !busy && onClose()}/>
      <Product title={listing.title} images={listing.photoUrls} amount={offer.terms.itemAmountCents} summary={`${offerPaymentLabel(offer.terms)} · ${offer.terms.fulfillment === 'on_campus' ? 'Meeting' : 'Delivery'}`}/>
      <section className={css.details}><h4>{delivery ? 'Delivery details' : 'Meeting details'}</h4><OfferTermsSummary terms={offer.terms} showItemOffer={false} showDeliveryFee={false} showDeliveryArea={false}/></section>
      {delivery && <section className={css.details}><h4>Delivery destination</h4>
        <div className={css.destinationCard}>
          <div className={css.requirement}><MapPin size={24}/><div><strong>{buyer ? 'Your delivery address' : 'Buyer delivery area'}</strong><p className={addressReady ? css.ready : css.muted}>{addressReady ? 'Ready' : buyer ? 'Address required' : 'Waiting for Buyer'}</p></div>{addressReady ? <CheckCircle2 size={22} className={css.ready}/> : buyer ? <ShiningButton variant={variant} size="compact" showArrow={false} disabled={!valid || busy || loading} onClick={()=>setSetup('delivery_address')}>Set up</ShiningButton> : <Clock3 size={20}/>}</div>
          {offer.terms.fulfillment === 'delivery' && offer.terms.deliveryArea && <><p className={css.muted}>Agreed delivery area</p><AgreementDeliveryArea terms={offer.terms}/></>}
          {buyer && addressReady && offer.status === 'Active' && <BuyerAddressPreview key={`${viewerId}:${offer.id}:${offer.updatedAt}`} offerId={offer.id} variant={variant}/>}
          {!buyer && <p className={css.muted}>The full delivery address is not shared in the Agreement. After payment, use the authorized Order delivery details.</p>}
        </div>
      </section>}
      <section className={`${css.details} ${css.paymentSummary}`}><h4>Payment summary</h4><OfferEconomicsSummary terms={offer.terms} buyer={buyer} accepted={false}/><p className={css.muted}>Estimated from the current Offer. Confirming the Agreement does not charge you.</p></section>
      {rows.length > 0 && <section className={css.details}><h4>Payment requirements</h4>{rows.map(row => { const Icon = row.icon; const self = row.owner === (buyer ? 'buyer' : 'seller'); return <div className={css.requirement} key={row.kind}><Icon size={24}/><div><strong>{self ? row.kind === 'interac' ? 'Your Interac receiving email' : row.kind === 'payment_method' ? 'Your payment method' : 'Your payout account' : row.label}</strong><p className={row.ok ? css.ready : css.muted}>{row.ok ? 'Ready' : self ? 'Setup required' : `Waiting for ${row.owner}`}</p></div>{row.ok ? <CheckCircle2 size={22} className={css.ready}/> : self ? <ShiningButton variant={variant} size="compact" showArrow={false} disabled={!valid || busy || loading} onClick={() => setSetup(row.kind)}>Set up</ShiningButton> : <Clock3 size={20}/>}</div> })}<p className={css.muted}>{method === 'uu' ? 'Securely managed by Stripe. Confirming does not charge you.' : 'Direct transfers outside UU are not protected by UU.'}</p></section>}
      <section className={css.details}><h4>Confirmation</h4><Confirmation buyer={state?.buyerConfirmedAt} seller={state?.sellerConfirmedAt} viewerBuyer={buyer}/></section>
      {!valid && <p role="alert">{state?.blockReason === 'delivery_dates_required' ? 'Revise this Offer to add dispatch and estimated arrival dates.' : state?.blockReason === 'delivery_dispatch_passed' ? 'The dispatch date has passed. Revise the Offer.' : 'This Offer is no longer available for confirmation. Review the latest offer.'}</p>}
      {method === 'unknown' && <p role="alert">Payment method was not recorded. Revise the Offer to choose Cash or Interac.</p>}
      {error && <p role="alert">{error}</p>}
      <ShiningButton variant={variant} widthMode="full" loading={busy} disabled={busy || loading || !valid || !ready || method === 'unknown' || (!!own && !(both && allReady))}
        onClick={async () => { if(lock.current) return; lock.current=true;setBusy(true);setError('');try{command.current ??= crypto.randomUUID(); await onConfirm(offer,command.current)}catch(e){setError(e instanceof Error ? e.message : 'Unable to confirm. Refresh and retry.');await onRefresh()}finally{lock.current=false;setBusy(false)} }}>
        {own ? both && allReady ? 'Complete Agreement' : 'Waiting for other participant' : 'Confirm Agreement'}
      </ShiningButton>
      <p className={css.muted}>{!ready ? 'Complete your own setup before confirming.' : !allReady ? 'The other participant still needs to complete setup.' : 'Both participants must confirm the same Offer.'}</p>
    </div>
  </FadingDialog>
}
export function AgreementCard({ agreement, onView, viewerId, channel, inlineView = false, onClose }: { agreement: Agreement; onView: () => void; viewerId?: string; channel?: 'shop'|'resale'; inlineView?: boolean; onClose?: () => void }) {
  const [open,setOpen] = useState(false)
  const [order,setOrder] = useState<FormalOrder | null>(null)
  const [photos,setPhotos] = useState<string[]>([])
  const [error,setError] = useState('')
  const confirmed = Boolean(agreement.buyerConfirmedAt && agreement.sellerConfirmedAt)
  useEffect(() => {
    if (!viewerId) return undefined
    let live=true
    setOrder(null);setPhotos([]);setError('')
    const role = viewerId === agreement.buyerId ? 'purchases' : 'sales'
    void getOrders(role).then(r => { if(live) setOrder(r.orders.find(o=>o.id===agreement.id)||null) }).catch(()=>{if(live)setError('Unable to load the Order. Reopen to retry.')})
    void readOrderFlow<Array<{previewUrl:string}>>(agreement.id,'snapshot-media').then(r=>{if(live)setPhotos(r.map(x=>x.previewUrl))}).catch(()=>{})
    return ()=>{live=false}
  },[agreement.id,viewerId,open])
  const terms = agreement.terms
  const variant = (order?.listingProvenance?.channel || channel) === 'shop' ? 'green' : 'purple'
  const print = () => { if (!order || !agreement.buyerConfirmedAt || !agreement.sellerConfirmedAt || !openAgreementPrint({order,terms,buyerConfirmedAt:agreement.buyerConfirmedAt,sellerConfirmedAt:agreement.sellerConfirmedAt})) setError('Unable to open print. Check the Order and popup permissions.') }
  return <article className={onClose ? css.record : css.card} data-agreement-status={agreement.status} data-channel={variant === 'green' ? 'shop' : 'resale'}>
    <Title confirmed={confirmed} close={onClose} print={confirmed ? print : undefined}/>
    {!confirmed && <p className={css.muted}>Order {agreement.status}. Check recorded confirmation status.</p>}
    <Product title={agreement.listingTitle} images={photos} amount={terms.itemAmountCents} summary={`${offerPaymentLabel(terms)} · ${terms.fulfillment === 'on_campus' ? 'Meeting' : 'Delivery'}`}/>
    <Confirmation buyer={agreement.buyerConfirmedAt} seller={agreement.sellerConfirmedAt}/>
    {agreement.status !== 'open' && <p className={css.muted}>Order {agreement.status}</p>}
    <ShiningButton variant={variant} widthMode="full" onClick={onView}>{confirmed ? 'Go to Order' : 'View Order'}</ShiningButton>
    <button type="button" className={css.view} onClick={()=>setOpen(v=>!v)}>{open && inlineView ? 'Hide Agreement' : 'View Agreement'}</button>
    {open && inlineView && <section className={css.details}><OfferTermsSummary terms={terms}/><p className={css.muted}>Agreement records transaction terms, not proof of payment or delivery.</p></section>}
    {error && <p role="alert">{error}</p>}
    {open && !inlineView && <FadingDialog className={css.dialog} aria-label="View Agreement" onRequestClose={()=>setOpen(false)} focusAtTop><div className={css.dialogBody} data-channel={variant === 'green' ? 'shop' : 'resale'}><Title confirmed={confirmed} close={()=>setOpen(false)} print={confirmed ? print : undefined}/><Product title={agreement.listingTitle} images={photos} amount={terms.itemAmountCents} summary={offerPaymentLabel(terms)}/><section className={css.details}><OfferTermsSummary terms={terms}/></section><Confirmation buyer={agreement.buyerConfirmedAt} seller={agreement.sellerConfirmedAt}/><p className={css.muted}>Agreement records transaction terms, not proof of payment or delivery.</p><ShiningButton variant={variant} widthMode="full" onClick={onView}>Go to Order</ShiningButton></div></FadingDialog>}
  </article>
}

export function FadingAgreementResult({ agreement, userId, channel, onClose, onOrder }: { agreement:Agreement; userId:string; channel?:'shop'|'resale'; onClose:()=>void; onOrder:()=>void }) {
  return <FadingDialog className={`${css.dialog} ${css.recordDialog}`} aria-label="Agreement record" onRequestClose={onClose} focusAtTop><div className={css.dialogBody} data-channel={channel}><AgreementCard agreement={agreement} viewerId={userId} channel={channel} inlineView onView={onOrder} onClose={onClose}/></div></FadingDialog>
}
