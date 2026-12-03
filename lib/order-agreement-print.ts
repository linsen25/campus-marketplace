import { orderNumber } from '@/lib/order-presentation'
import { offerPaymentLabel } from '@/lib/offer-payment-method'
import { displayDeliveryDate } from '@/lib/offer-delivery-dates'
import type { OfferTerms } from '@/types/offer'
import type { FormalOrder } from '@/types/order'

const html = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, (c) => {
  const entities: Record<string, string> = {
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }
  return entities[c]
})

const money = (cents: number) =>
  new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(cents / 100)

const date = (value: string | null | undefined) => {
  if (!value || Number.isNaN(Date.parse(value))) return 'Not available'
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Toronto', dateStyle: 'medium', timeStyle: 'short',
  }).format(new Date(value)) + ' (Toronto)'
}

const line = (label: string, value: unknown) =>
  `<div class="line"><span>${html(label)}</span><strong>${html(value)}</strong></div>`

const printStyles = `
      @page {size:A4; margin:14mm}
      *{box-sizing:border-box}body{margin:0;background:#f3f0f7;color:#261b30;font:12px/1.52 Arial,Helvetica,sans-serif}
      .toolbar{max-width:210mm;margin:14px auto;display:flex;justify-content:space-between;align-items:center;gap:12px}
      .toolbar button{border:0;background:#8035ee;color:#fff;border-radius:20px;padding:10px 20px;font-weight:700;cursor:pointer}
      main{width:210mm;max-width:100%;min-height:276mm;background:#fff;padding:16mm;margin:0 auto;box-shadow:0 3px 25px #27143720}
      header{display:flex;align-items:center;justify-content:space-between;gap:24px;border-bottom:2px solid #ded0ee;padding-bottom:18px}
      .brand{display:flex;align-items:center;gap:12px}.brand img{height:38px;max-width:52px;object-fit:contain}
      .brand b{font-size:17px;display:block}.brand small{display:block;color:#72667a}
      .doc{font-size:16px;font-weight:800;letter-spacing:1px;color:#8035ee;text-align:right}
      .pill{font-size:10px;color:#6939a0;text-align:right}.order{margin:22px 0 18px}
      .overline{font-size:10px;text-transform:uppercase;letter-spacing:1.1px;color:#73687d;font-weight:700}
      .order strong{font-size:16px;overflow-wrap:anywhere;display:block;margin:4px 0}
      .muted{color:#776b81;font-size:11px}.parties{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:18px 0}
      .party{background:#f8f5fb;border-radius:10px;padding:14px}.party b{display:block;font-size:14px;margin:4px 0;color:#29815d}
      .section{margin:18px 0;break-inside:avoid}.section h2{font-size:14px;margin:0 0 10px;border-bottom:1px solid #e9e1f0;padding-bottom:8px}
      .line{display:flex;justify-content:space-between;gap:16px;padding:6px 0}.line span{color:#685e73;flex:1}.line strong{text-align:right;flex:1;overflow-wrap:anywhere}
      .item{display:flex;gap:12px;align-items:center;justify-content:space-between}.item b{font-size:14px}.price{color:#8035ee;font-weight:800;font-size:17px}
      .meet{background:#f8f5fb;padding:14px;border-radius:10px}.notice{font-size:11px;color:#55495f;line-height:1.6}
      footer{margin-top:26px;padding-top:12px;border-top:1px solid #ded0ee;display:flex;justify-content:space-between;gap:12px;font-size:9px;color:#73687d}
      @media print{body{background:#fff}.toolbar{display:none}main{width:auto;max-width:none;min-height:0;padding:0;box-shadow:none}}
`

/** Browser-native A4 print sheet; user chooses Save as PDF in their print dialog. */
export function openAgreementPrint(args: {
  order: FormalOrder
  terms: OfferTerms
  buyerConfirmedAt: string
  sellerConfirmedAt: string
}): boolean {
  const { order, terms, buyerConfirmedAt, sellerConfirmedAt } = args
  if (!order.v2 || !order.economics || !buyerConfirmedAt || !sellerConfirmedAt) return false
  const listing = order.snapshot.listing
  const last = [buyerConfirmedAt, sellerConfirmedAt].sort((a,b) => Date.parse(b) - Date.parse(a))[0]
  const payment = terms.paymentMode === 'external'
    ? terms.paymentMode === 'external' && 'paymentMethod' in terms && terms.paymentMethod === 'interac_etransfer' ? 'Interac e-Transfer (outside UU)' : 'Cash / outside UU'
    : 'UU Pay'
  const fulfillment = terms.fulfillment === 'on_campus'
    ? ['Meeting location', terms.meetupLocation || 'Not set', 'Meeting time', date(terms.scheduledAt)]
    : ['Delivery area', terms.deliveryArea ? `${terms.deliveryArea.cityLabel}, ${terms.deliveryArea.provinceCode} · ${terms.deliveryArea.postalPrefix}` : 'Not recorded', 'Delivery method', terms.deliveryMethod === 'courier' ? 'Courier / shipping' : terms.deliveryMethod === 'seller_delivery' ? 'Seller delivery' : 'Not recorded']
  // No buyer/seller real name or email is inferred from IDs; do not leak private addresses.
  const sheet = `<!doctype html><html lang="en"><head><meta charset="utf-8" />
    <title>Agreement-${html(orderNumber(order.id))}</title>
    <style>${printStyles}</style></head><body>
    <div class="toolbar"><span>This is a print-ready agreement. Choose <b>Save as PDF</b> in the print dialog.</span><button onclick="window.print()">Print / Save PDF</button></div>
    <main><header><div class="brand"><img src="/static/icons/uu-logo.svg" alt="UU logo"/><div><b>Usual &amp; Unusual</b><small>Order agreement record</small></div></div><div><div class="doc">ORDER AGREEMENT</div><div class="pill">BOTH PARTIES CONFIRMED</div></div></header>
    <section class="order"><div class="overline">Order number</div><strong>#${html(orderNumber(order.id))}</strong><div class="muted">Created ${html(date(order.createdAt))} · Agreement confirmed ${html(date(last))}</div></section>
    <div class="parties"><div class="party"><div class="overline">Seller</div><b>✓ Confirmed</b><div class="muted">${html(date(sellerConfirmedAt))}</div></div><div class="party"><div class="overline">Buyer</div><b>✓ Confirmed</b><div class="muted">${html(date(buyerConfirmedAt))}</div></div></div>
    <section class="section"><h2>Item &amp; Payment</h2><div class="item"><div><b>${html(listing.title)}</b><div class="muted">Condition: ${html(order.v2.condition)} · ${html(listing.category)}</div></div><span class="price">${html(money(order.economics.itemCents))}</span></div>
    ${line('Agreed item price', money(order.economics.itemCents))}${terms.fulfillment === 'delivery' ? line('Delivery fee',money(order.economics.deliveryCents)) : ''}${line('Buyer total',money(order.economics.buyerTotalCents))}${line('Payment method',payment)}${line('Fulfillment',terms.fulfillment === 'on_campus' ? 'In-person meeting' : 'Delivery')}</section>
    <section class="section meet"><h2>Fulfillment Details</h2>${line(fulfillment[0],fulfillment[1])}${line(fulfillment[2],fulfillment[3])}${terms.fulfillment === 'delivery' ? line('Dispatch date',displayDeliveryDate(terms.dispatchDate))+line('Estimated arrival date',displayDeliveryDate(terms.estimatedArrivalDate)) : ''}${'meetingLocationDetail' in terms && terms.meetingLocationDetail ? line('Location details',terms.meetingLocationDetail) : ''}${terms.note ? line('Agreement note',terms.note) : ''}</section>
    <section class="section"><h2>Important Information</h2><p class="notice">This document records the confirmed terms of the Order. It does not prove that payment was made, the item was handed over, or the Order is complete. ${terms.paymentMode === 'external' ? 'Payments outside UU are not verified, protected or refunded by UU.' : 'Payment and protection status must be checked in the Order itself.'} Meeting details may be changed later; consult the current Order before meeting.</p></section>
    <footer><span>Generated ${html(date(new Date().toISOString()))} · Usual &amp; Unusual</span><strong>AGREEMENT · NOT A RECEIPT</strong></footer></main>
    </body></html>`
  const popup = window.open('', '_blank')
  if (!popup) return false
  popup.document.open()
  popup.document.write(sheet)
  popup.document.close()
  return true
}


/** Completed transaction record; never a bank or payment-provider receipt. */
export function openCompletedOrderPrint(args: {
  order: FormalOrder
  terms: OfferTerms
  role: 'buyer' | 'seller'
  transactionRows: ReadonlyArray<readonly [string, string]>
}): boolean {
  const { order, terms, role, transactionRows } = args
  if (order.lifecycle !== 'completed' || !order.v2) return false
  const listing = order.snapshot.listing
  const external = terms.paymentMode === 'external'
  const payment = external
    ? terms.paymentMethod === 'interac_etransfer' ? 'Interac e-Transfer (outside UU)'
      : terms.paymentMethod === 'in_person' ? 'Cash (outside UU)' : 'External payment (method not recorded)'
    : 'UU Pay'
  const amount = (value: number | null | undefined) =>
    typeof value === 'number' && Number.isFinite(value) ? money(value) : 'Not recorded'
  const economics = order.economics
  const pricing = [
    line('Agreed item price', amount(economics?.itemCents ?? order.itemAmount)),
    ...(terms.fulfillment === 'delivery' ? [line('Delivery fee', amount(economics?.deliveryCents ?? order.shippingAmount))] : []),
    ...(role === 'buyer' ? [
      line('Buyer service fee', amount(economics?.buyerServiceFeeCents ?? order.serviceFee)),
      line('Buyer total', amount(economics?.buyerTotalCents ?? order.totalAmount)),
    ] : [
      line('Seller platform fee', amount(economics?.sellerPlatformFeeCents)),
      line('Seller transaction amount', amount(economics?.sellerGrossCents)),
    ]),
    line('Payment method', payment),
    line('Payment status', external ? 'Outside UU — payment not independently verified by UU' : order.paymentStatus),
    ...(!external && role === 'seller' ? [line('Payout status', order.payoutStatus.replaceAll('_', ' '))] : []),
  ].join('')
  const fulfillment = [
    line('Fulfillment', terms.fulfillment === 'on_campus' ? 'In-person meeting' : 'Delivery'),
    ...(terms.fulfillment === 'on_campus' ? [
      line('Meeting location', terms.meetupLocation || 'Not recorded'),
      ...(terms.meetingLocationDetail ? [line('Location details', terms.meetingLocationDetail)] : []),
      line('Scheduled meeting time', date(terms.scheduledAt)),
    ] : [
      line('Delivery method', terms.deliveryMethod === 'courier' ? 'Courier / shipping' : terms.deliveryMethod === 'seller_delivery' ? 'Seller delivery' : 'Not recorded'),
      line('Dispatch date', displayDeliveryDate(terms.dispatchDate)),
      line('Estimated arrival date', displayDeliveryDate(terms.estimatedArrivalDate)),
      line('Delivery area', terms.deliveryArea ? `${terms.deliveryArea.cityLabel}, ${terms.deliveryArea.provinceCode} · ${terms.deliveryArea.postalPrefix}` : 'Not recorded'),
    ]),
    ...(terms.note ? [line('Agreement note', terms.note)] : []),
    line('Fulfillment status', order.fulfillmentStatus.replaceAll('_', ' ')),
  ].join('')
  const recorded = (label: string) => transactionRows.find(([name]) => name === label)?.[1] ?? 'Not recorded'
  const rows = transactionRows.map(([label, value]) => line(label, value)).join('')
  const notice = external
    ? 'This record confirms the recorded order outcome, not the transfer of funds. External payments are not independently verified, protected or refunded by UU.'
    : 'This record confirms the recorded order outcome. It is not a payment-provider receipt, tax invoice or independent proof of settlement.'
  const sheet = `<!doctype html><html lang="en"><head><meta charset="utf-8" />
    <title>Completed-Order-${html(orderNumber(order.id))}</title><style>${printStyles}</style></head><body>
    <div class="toolbar"><span>Print-ready completed order record. Choose <b>Save as PDF</b> in the print dialog.</span><button onclick="window.print()">Print / Save PDF</button></div>
    <main><header><div class="brand"><img src="/static/icons/uu-logo.svg" alt="UU logo"/><div><b>Usual &amp; Unusual</b><small>Completed transaction record</small></div></div><div><div class="doc">COMPLETED ORDER</div><div class="pill">ORDER COMPLETED</div></div></header>
    <section class="order"><div class="overline">Order number</div><strong>#${html(orderNumber(order.id))}</strong><div class="muted">${html(role === 'buyer' ? 'Buyer copy' : 'Seller copy')} · ${html(order.listingProvenance?.channel === 'shop' ? order.listingProvenance.shopName : 'Resale / marketplace')}</div><div class="muted">Created ${html(date(order.createdAt))} · Completed ${html(recorded('Order completed at'))}</div></section>
    <div class="parties"><div class="party"><div class="overline">Seller</div><b>${html(order.snapshot.seller)}</b><div class="muted">Agreement confirmed: ${html(recorded('Seller confirmed Agreement'))}</div></div><div class="party"><div class="overline">Buyer</div><b>${html(order.snapshot.buyer)}</b><div class="muted">Agreement confirmed: ${html(recorded('Buyer confirmed Agreement'))}</div></div></div>
    <section class="section"><h2>Item &amp; Payment</h2><div class="item"><div><b>${html(listing.title)}</b><div class="muted">Condition: ${html(order.v2.condition)} · ${html(listing.category)}</div></div><span class="price">${html(amount(economics?.itemCents ?? order.itemAmount))}</span></div>${pricing}</section>
    <section class="section meet"><h2>Fulfillment Details</h2>${fulfillment}</section>
    <section class="section"><h2>Transaction Details</h2>${rows}</section>
    <section class="section"><h2>Important Information</h2><p class="notice">${html(notice)}</p></section>
    <footer><span>Generated ${html(date(new Date().toISOString()))} · Usual &amp; Unusual</span><strong>COMPLETED ORDER · TRANSACTION RECORD · NOT A RECEIPT</strong></footer></main></body></html>`
  const popup = window.open('', '_blank')
  if (!popup) return false
  popup.document.open()
  popup.document.write(sheet)
  popup.document.close()
  return true
}
