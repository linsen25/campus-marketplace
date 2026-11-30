const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const ts = require('typescript')

class ListingApiError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}

const source = fs.readFileSync(
  path.join(__dirname, '..', 'lib/server/shop-billing-cancel.ts'),
  'utf8'
)
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: 1, target: 7, esModuleInterop: true },
}).outputText

let owner = 'owner-a'
let state = 'ready'
let updateFailure = false
let customer = 'cus_OwnerA'
let stripeCustomer = 'cus_OwnerA'
let subscription = 'sub_OwnerA'
let calls = []
const rpc = async (name, params) => {
  calls.push({ name, params })
  if (name === 'marketplace_shop_billing_prepare_cancel') {
    if (state === 'none') return { data: { state: 'none' }, error: null }
    if (state === 'already_requested')
      return { data: { state: 'already_requested' }, error: null }
    return {
      data: { state, subscriptionId: subscription, customerId: customer },
      error: null,
    }
  }
  if (name === 'marketplace_shop_billing_record_cancel_request')
    return { data: { state: 'cancel_at_period_end' }, error: null }
  return { data: null, error: { code: 'XX000' } }
}

const loaded = { exports: {} }
new Function('require', 'module', 'exports', compiled)(
  (name) => {
    if (name === '@/lib/listing-validation') return { ListingApiError }
    if (name === '@/lib/server/marketplace-auth')
      return { requireMarketplaceUser: async () => ({ id: owner }) }
    if (name === '@/lib/server/financial-capabilities-service')
      return { createTrustedFinancialClient: () => ({ rpc }) }
    if (name === '@/lib/server/shop-billing-environment')
      return {
        shopBillingCancellationEnabled: () => true,
        shopBillingCheckoutConfiguration: () => ({ platform: 'acct_Test' }),
      }
    if (name === '@/lib/server/stripe-runtime')
      return {
        stripeRuntime: async () => ({
          stripe: {
            subscriptions: {
              update: async (id, value) => {
                if (updateFailure) throw new Error('provider unavailable')
                assert.equal(id, subscription)
                assert.deepEqual(value, { cancel_at_period_end: true })
                return {
                  id,
                  customer: stripeCustomer,
                  livemode: false,
                  cancel_at_period_end: true,
                  cancel_at: 1768000000,
                  items: { data: [{ current_period_end: 1769000000 }] },
                }
              },
            },
          },
        }),
      }
    if (name === '@/lib/supabase/server')
      return { createMarketplaceClient: () => ({}) }
    return require(name)
  },
  loaded,
  loaded.exports
)

async function main() {
  const first = await loaded.exports.cancelShopBillingAutoRenew({})
  assert.equal(first.status, 'scheduled')
  assert.equal(first.periodEnd, new Date(1769000000 * 1000).toISOString())
  assert.notEqual(first.periodEnd, new Date(1768000000 * 1000).toISOString())
  assert.equal(calls.filter((call) => call.name.includes('record')).length, 1)

  state = 'already_requested'
  const repeated = await loaded.exports.cancelShopBillingAutoRenew({})
  assert.equal(repeated.status, 'already_requested')
  assert.equal(calls.filter((call) => call.name.includes('record')).length, 1)

  state = 'none'
  await assert.rejects(
    () => loaded.exports.cancelShopBillingAutoRenew({}),
    (error) => error instanceof ListingApiError && error.status === 409
  )

  state = 'ready'
  updateFailure = true
  await assert.rejects(() => loaded.exports.cancelShopBillingAutoRenew({}))
  updateFailure = false

  customer = 'cus_WrongOwner'
  await assert.rejects(() => loaded.exports.cancelShopBillingAutoRenew({}))
  customer = 'cus_OwnerA'
  stripeCustomer = 'cus_OwnerA'
  owner = 'owner-b'
  // The RPC always receives the authenticated owner; there is no browser
  // Subscription ID parameter that could select owner-a's binding.
  await loaded.exports.cancelShopBillingAutoRenew({})
  assert.equal(calls.at(-2).params.p_owner, 'owner-b')

  console.log(
    'PASS Shop Billing cancellation fixtures: owner-scoped binding, Test-only cancellation, idempotency, Stripe failure, binding rejection, and paid-period boundary.'
  )
}
main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
