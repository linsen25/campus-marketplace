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
  trustedOrderHistoryCandidates,
  withTrustedOrderHistory,
} = load('lib/order-history-receipt.ts')
const migration = fs.readFileSync(
  'supabase/migrations/20261123100000_order_history_trusted_events.sql',
  'utf8'
)
const service = fs.readFileSync('lib/server/orders-service.ts', 'utf8')

assert.match(migration, /security definer[\s\S]*set search_path = ''/i)
assert.match(migration, /is_verified_user\(\)/)
assert.match(migration, /current_order\.buyer_id is distinct from auth\.uid\(\)/)
assert.match(migration, /current_order\.seller_id is distinct from auth\.uid\(\)/)
assert.match(migration, /revoke all on function public\.marketplace_order_history_events/)
assert.match(migration, /grant execute on function public\.marketplace_order_history_events\(uuid\)\s+to authenticated/)
assert.match(migration, /'payment_paid'/)
assert.match(migration, /'external_exchange_buyer_confirmed'/)
assert.match(migration, /'external_exchange_seller_confirmed'/)
assert.match(migration, /'external_exchange_completed'/)
assert.match(migration, /'handoff_confirmed'/)
assert.match(migration, /'courier_shipped'/)
assert.match(migration, /'courier_delivered'/)
assert.match(migration, /'order_completed'/)
assert.match(migration, /'interac_buyer_reported'/)
assert.match(migration, /'interac_seller_confirmed'/)
assert.match(migration, /'protection_completed'/)
assert.doesNotMatch(migration, /buyer_reference/i)
assert.doesNotMatch(migration, /tracking_reference/i)
assert.match(service, /marketplace_order_history_events/)
assert.match(service, /error\?\.code === 'PGRST202'\) return \[\]/)
assert.match(service, /withTrustedOrderHistory/)

const candidates = trustedOrderHistoryCandidates([
  {
    id: 'payment',
    eventType: 'payment_paid',
    occurredAt: '2026-11-23T10:00:00.000Z',
    actorRole: 'system',
  },
  {
    id: 'interac',
    eventType: 'interac_seller_confirmed',
    occurredAt: '2026-11-23T10:01:00.000Z',
    actorRole: 'seller',
  },
  {
    id: 'unknown',
    eventType: 'refund_succeeded',
    occurredAt: '2026-11-23T10:02:00.000Z',
    actorRole: 'system',
  },
  {
    id: 'undated',
    eventType: 'courier_shipped',
    occurredAt: null,
    actorRole: 'seller',
  },
])
assert.deepEqual(
  candidates.map((candidate) => candidate.kind),
  ['payment_paid', 'interac_seller_confirmed', 'courier_shipped']
)

const order = {
  id: 'order-1',
  createdAt: '2026-11-23T09:00:00.000Z',
  acceptedAt: null,
  paymentPaidAt: null,
  lifecycle: 'completed',
  cancellation: null,
}
const projected = withTrustedOrderHistory(order, [
  {
    id: 'provider-payment',
    eventType: 'payment_paid',
    occurredAt: '2026-11-23T10:01:00.000Z',
    actorRole: 'system',
  },
  {
    id: 'completed',
    eventType: 'order_completed',
    occurredAt: '2026-11-23T10:03:00.000Z',
    actorRole: 'system',
  },
  {
    id: 'completed',
    eventType: 'order_completed',
    occurredAt: '2026-11-23T10:04:00.000Z',
    actorRole: 'system',
  },
])
assert.deepEqual(
  projected.history.map((event) => event.kind),
  ['order_created', 'payment_paid', 'order_completed']
)

const paid = withTrustedOrderHistory(
  { ...order, paymentPaidAt: '2026-11-23T10:00:00.000Z' },
  [
    {
      id: 'payment-event',
      eventType: 'payment_paid',
      occurredAt: '2026-11-23T10:00:01.000Z',
      actorRole: 'system',
    },
  ]
)
assert.equal(
  paid.history.filter((event) => event.kind === 'payment_paid').length,
  1
)

console.log(
  'PASS trusted Order History events: allowlisted participant facts, redaction, stable deduplication, and no fabricated refund event'
)
