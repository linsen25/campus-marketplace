const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

function load(file) {
  const full = path.resolve(file)
  const module = { exports: {} }
  const code = ts.transpileModule(fs.readFileSync(full, 'utf8'), {
    fileName: full,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText
  new Function('require', 'module', 'exports', code)(
    (name) => {
      throw new Error(`Unexpected runtime import: ${name}`)
    },
    module,
    module.exports
  )
  return module.exports
}

const {
  buildOrderHistory,
  buildOrderReceipt,
  normaliseOrderHistory,
  withOrderHistoryAndReceipt,
  withTrustedOrderHistory,
} = load('lib/order-history-receipt.ts')

const ordersServiceSource = fs.readFileSync(
  'lib/server/orders-service.ts',
  'utf8'
)
assert.match(ordersServiceSource, /withOrderHistoryAndReceipt\(\{/)
assert.match(ordersServiceSource, /withTrustedOrderHistory\(\s*projected/)

const base = {
  id: 'order-1',
  requestId: 'request-1',
  conversationId: 'conversation-1',
  listingId: 'listing-1',
  buyerId: 'buyer-1',
  sellerId: 'seller-1',
  protocolVersion: 2,
  snapshot: {
    buyer: 'Buyer',
    seller: 'Seller',
    listing: {
      id: 'listing-1',
      liveId: 'listing-1',
      title: 'Frozen item',
      price: 12000,
      currency: 'CAD',
      category: 'Electronics',
      availability: 'unavailable',
      photoUrls: ['https://signed.example/item.jpg'],
    },
    draft: { price: 10000, fulfillment: 'shipping' },
  },
  lifecycle: 'cancelled',
  cancellation: {
    at: '2026-11-21T10:04:00.000Z',
    byRole: 'seller',
    reasonCode: 'seller_unavailable',
    reason: 'Seller unavailable',
    note: 'No longer available',
  },
  holdsListing: false,
  moneyStatus: 'v2_pending',
  paymentStatus: 'paid',
  paymentPaidAt: '2026-11-21T10:03:00.000Z',
  payoutStatus: 'not_eligible',
  fulfillmentStatus: 'awaiting_fulfillment',
  itemAmount: 10000,
  shippingAmount: 250,
  serviceFee: null,
  totalAmount: null,
  createdAt: '2026-11-21T10:00:00.000Z',
  acceptedAt: '2026-11-21T10:01:00.000Z',
  expiredAt: null,
  reservationStartedAt: '2026-11-21T10:01:00.000Z',
  reservationExpiresAt: null,
  v2: {
    condition: 'Used',
    description: 'Frozen snapshot',
    subcategory: 'Other',
    materialHash: 'hash',
    askingPriceCents: 12000,
    terms: {
      itemAmountCents: 10000,
      currency: 'CAD',
      paymentMode: 'external',
      paymentMethod: 'in_person',
      note: 'Meet at noon',
      fulfillment: 'on_campus',
      meetupLocation: 'Weldon Library',
      scheduledAt: '2026-11-22T12:00:00.000Z',
    },
  },
  economics: {
    itemCents: 10000,
    deliveryCents: 0,
    buyerServiceFeeCents: 0,
    buyerTotalCents: 10000,
    sellerPlatformFeeCents: 0,
    sellerGrossCents: 10000,
    feeRule: 'frozen',
  },
  meetup: {
    mutable: false,
    revisions: [
      {
        id: 'meetup-old',
        revision: 0,
        baseConfirmedId: null,
        location: 'Old place',
        scheduledAt: '2026-11-22T11:00:00.000Z',
        note: '',
        status: 'confirmed',
        proposerRole: 'buyer',
        deciderRole: 'seller',
        proposedAt: '2026-11-21T10:00:00.000Z',
        decidedAt: '2026-11-21T10:01:00.000Z',
      },
      {
        id: 'meetup-current',
        revision: 1,
        baseConfirmedId: 'meetup-old',
        location: 'Weldon Library',
        scheduledAt: '2026-11-22T12:00:00.000Z',
        note: 'Front door',
        status: 'confirmed',
        proposerRole: 'seller',
        deciderRole: 'buyer',
        proposedAt: '2026-11-21T10:02:00.000Z',
        decidedAt: '2026-11-21T10:03:00.000Z',
      },
    ],
  },
}

assert.deepEqual(
  buildOrderHistory(base).map((event) => event.kind),
  ['order_created', 'order_accepted', 'payment_paid', 'order_cancelled']
)
assert.equal(buildOrderHistory(base)[1].source, 'request')
assert.match(buildOrderHistory(base)[1].id, /^order-1:/)
assert.equal(buildOrderHistory(base).at(-1).actorRole, 'seller')
assert.equal(buildOrderHistory(base).at(-1).detail, 'Seller unavailable')

const deduped = normaliseOrderHistory([
  {
    id: 'order-1:payment-paid',
    kind: 'payment_paid',
    occurredAt: '2026-11-21T10:03:00.000Z',
    actorRole: null,
    label: 'Payment paid',
    source: 'payment',
  },
  {
    id: 'order-1:payment-paid',
    kind: 'payment_paid',
    occurredAt: '2026-11-21T10:02:00.000Z',
    actorRole: null,
    label: 'Payment paid',
    source: 'payment',
  },
  {
    id: 'missing-time',
    kind: 'order_created',
    occurredAt: null,
    actorRole: null,
    label: 'Order created',
    source: 'order',
  },
])
assert.deepEqual(
  deduped.map((event) => event.id),
  ['order-1:payment-paid']
)

const missingTimes = buildOrderHistory({
  ...base,
  createdAt: 'not-a-timestamp',
  acceptedAt: null,
  paymentPaidAt: null,
  cancellation: null,
  lifecycle: 'open',
})
assert.deepEqual(missingTimes, [])
assert.equal(
  buildOrderHistory({
    ...base,
    paymentStatus: 'refunded',
    paymentPaidAt: null,
  }).some((event) => event.kind === 'payment_refunded'),
  false
)
assert.deepEqual(
  buildOrderHistory({
    ...base,
    lifecycle: 'expired',
    cancellation: null,
    paymentStatus: 'pending',
    paymentPaidAt: null,
    expiredAt: '2026-11-21T10:06:00.000Z',
  }).map((event) => event.kind),
  ['order_created', 'order_accepted', 'reservation_expired']
)
assert.deepEqual(
  buildOrderHistory({
    ...base,
    lifecycle: 'completed',
    cancellation: null,
    paymentStatus: 'refunded',
  }).map((event) => event.kind),
  ['order_created', 'order_accepted', 'payment_paid']
)

const receipt = buildOrderReceipt(base)
assert.equal(receipt.listing.condition, 'Used')
assert.equal(receipt.agreement.buyerTotalCents, 10000)
assert.equal(receipt.payment.agreedMethod, 'in_person')
assert.equal(receipt.payment.paidAt, base.paymentPaidAt)
assert.deepEqual(receipt.fulfillment.confirmedMeetup, {
  location: 'Weldon Library',
  scheduledAt: '2026-11-22T12:00:00.000Z',
  note: 'Front door',
  confirmedAt: '2026-11-21T10:03:00.000Z',
})

const legacyReceipt = buildOrderReceipt({
  ...base,
  protocolVersion: 1,
  v2: undefined,
})
assert.equal('terms' in legacyReceipt.agreement, false)
assert.equal('agreedMethod' in legacyReceipt.payment, false)
assert.equal('plannedTerms' in legacyReceipt.fulfillment, false)

const projected = withOrderHistoryAndReceipt(base)
assert.notEqual(projected, base)
assert.equal(projected.history.length, 4)
assert.equal(projected.receipt.orderId, base.id)
assert.equal(base.history, undefined)
assert.equal(base.receipt, undefined)

console.log(
  'PASS order History/Receipt projection: authoritative timestamps only, stable ordering/deduplication, V1/V2 compatibility, cancellation/payment facts, and no fabricated refund data'
)

// Same-time events are ordered by workflow without inventing timestamps.
const at = '2026-11-21T10:05:00.000Z'
const facts = [
  {
    id: 'a-complete',
    eventType: 'order_completed',
    occurredAt: at,
    actorRole: 'system',
  },
  {
    id: 'z-handoff',
    eventType: 'handoff_confirmed',
    occurredAt: at,
    actorRole: 'seller',
  },
  {
    id: 'buyer',
    eventType: 'agreement_buyer_confirmed',
    occurredAt: '2026-11-21T10:02:00.000Z',
    actorRole: 'buyer',
  },
  {
    id: 'seller',
    eventType: 'agreement_seller_confirmed',
    occurredAt: '2026-11-21T10:01:30.000Z',
    actorRole: 'seller',
  },
  { id: 'unknown', eventType: 'unknown', occurredAt: at, actorRole: 'system' },
  {
    id: 'undated',
    eventType: 'agreement_buyer_confirmed',
    occurredAt: null,
    actorRole: 'buyer',
  },
]
const terminal = withTrustedOrderHistory(
  {
    ...base,
    lifecycle: 'completed',
    cancellation: null,
    acceptedAt: base.createdAt,
  },
  facts
)
assert.deepEqual(
  terminal.history.map((e) => e.kind),
  [
    'order_created',
    'order_accepted',
    'agreement_seller_confirmed',
    'agreement_buyer_confirmed',
    'payment_paid',
    'handoff_confirmed',
    'order_completed',
  ]
)
assert.equal(terminal.history.at(-1).occurredAt, at)
const distinctRawDuplicates = withTrustedOrderHistory(
  { ...base, lifecycle: 'completed', cancellation: null },
  [
    {
      id: 'raw-duplicate-a',
      eventType: 'handoff_confirmed',
      occurredAt: at,
      actorRole: 'seller',
    },
    {
      id: 'raw-duplicate-b',
      eventType: 'handoff_confirmed',
      occurredAt: at,
      actorRole: 'seller',
    },
  ]
)
assert.equal(
  distinctRawDuplicates.history.filter(
    (event) => event.kind === 'handoff_confirmed'
  ).length,
  2,
  'the projection deduplicates immutable IDs, not semantically distinct persisted facts'
)
console.log('PASS trusted Agreement events and same-time workflow ordering')
