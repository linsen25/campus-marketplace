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

const { orderHistoryOutcome, orderHistoryPaymentPresentation } = load(
  'lib/order-history-presentation.ts'
)
const detail = fs.readFileSync(
  'components/home/order-history-detail.tsx',
  'utf8'
)
const styles = fs.readFileSync(
  'components/home/order-history-detail.module.css',
  'utf8'
)
const route = fs.readFileSync('components/home/formal-order-detail.tsx', 'utf8')

assert.deepEqual(
  orderHistoryPaymentPresentation({
    receipt: { payment: { agreedMethod: 'in_person' } },
  }),
  { title: 'Cash on meetup', detail: 'No UU payment protection.' }
)
assert.deepEqual(
  orderHistoryPaymentPresentation({
    receipt: { payment: { agreedMethod: 'interac_etransfer' } },
  }),
  { title: 'Interac e-Transfer', detail: 'No UU payment protection.' }
)
assert.deepEqual(
  orderHistoryPaymentPresentation({
    receipt: { payment: { agreedMethod: 'uu_pay' } },
  }),
  {
    title: 'Pay by UU',
    detail: 'UU payment status is shown from the Order record.',
  }
)
assert.equal(
  orderHistoryPaymentPresentation({ receipt: { payment: {} } }).title,
  'External payment'
)

const cancelled = orderHistoryOutcome({
  lifecycle: 'cancelled',
  paymentStatus: 'paid',
  expiredAt: null,
  cancellation: {
    at: '2026-11-23T12:00:00.000Z',
    reason: 'Seller unavailable',
  },
})
assert.equal(cancelled.label, 'Cancelled')
assert.equal(cancelled.timestamp, '2026-11-23T12:00:00.000Z')
assert.equal(
  orderHistoryOutcome({ lifecycle: 'completed', paymentStatus: 'paid' })
    .timestamp,
  null
)
assert.equal(
  orderHistoryOutcome({ lifecycle: 'open', paymentStatus: 'refunded' }).label,
  'Refunded'
)
assert.equal(
  orderHistoryOutcome({
    lifecycle: 'expired',
    paymentStatus: 'pending',
    expiredAt: null,
  }).timestamp,
  null
)

assert.match(detail, /Cancellation stage unavailable/)
assert.match(detail, /Order quantity[\s\S]*Not recorded for this order/)
assert.match(
  detail,
  /Inventory at order time[\s\S]*Not recorded for this order/
)
assert.match(detail, /data-order-history="true"/)
assert.match(route, /props\.order\.paymentStatus === 'refunded'/)
assert.match(route, /<OrderHistoryDetail/)
assert.match(route, /const isParticipant/)
assert.doesNotMatch(detail, /OrderCurrentStep|OrderFlowCancellation/)
assert.match(styles, /@media \(max-width: 767px\)/)
assert.match(styles, /grid-template-columns: minmax\(0, 1fr\)/)

console.log(
  'PASS order History detail: payment-specific copy, trustworthy terminal timestamps, cancellation-stage disclosure, Shop snapshot gaps, read-only routing, and responsive layout contract'
)

assert.match(detail, /<h4>Transaction Details<\/h4>/)
assert.doesNotMatch(detail, /<h4>Order Outcome<\/h4>|<h4>Payment &amp; Fulfillment<\/h4>/)
assert.match(detail, /terms\?\.paymentMode !== 'external'/)
assert.match(detail, /Order completion time is not recorded/)
console.log('PASS consolidated transaction details contract')
