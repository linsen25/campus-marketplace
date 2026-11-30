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

const root = path.resolve(__dirname, '..')
const commands = new Map()
const customers = new Map()
const sessions = new Map()
let revision = 7
let failure = null
let customerCalls = 0
let sessionCalls = 0
let priceCalls = 0
const actionId = '10000000-0000-4000-8000-000000000001'

function rpc(_name, params) {
  if (failure === 'database') return { data: null, error: { code: 'XX000' } }
  if (failure === 'owner') return { data: null, error: { code: '42501' } }
  if (failure === 'existing') return { data: null, error: { code: '23505' } }
  const key = `${params.p_owner}:${params.p_action_id}`
  const current = commands.get(key)
  if (params.p_action === 'prepare') {
    if (params.p_value.membershipRevision !== revision)
      return { data: null, error: { code: '40001' } }
    if (current) return { data: current, error: null }
    const next = {
      state: 'prepared',
      providerCustomerId: null,
      checkoutSessionId: null,
      billingTerm: params.p_value.billingTerm,
      checkoutMode: params.p_value.checkoutMode,
      providerPriceId: params.p_value.priceId,
    }
    commands.set(key, next)
    return { data: next, error: null }
  }
  if (!current) return { data: null, error: { code: '23514' } }
  if (params.p_action === 'bind_customer')
    current.providerCustomerId = params.p_value.customerId
  if (params.p_action === 'record_checkout') {
    current.state = 'checkout_created'
    current.checkoutSessionId = params.p_value.sessionId
  }
  return { data: current, error: null }
}

const stripe = {
  prices: {
    retrieve: async (id) => {
      priceCalls += 1
      if (id === 'price_PlusMonthly')
        return {
          id,
          livemode: false,
          active: true,
          currency: 'cad',
          type: 'recurring',
          recurring: { interval: 'month', interval_count: 1 },
        }
      if (id === 'price_PlusOneMonth')
        return {
          id,
          livemode: false,
          active: true,
          currency: 'cad',
          type: 'one_time',
          recurring: null,
        }
      return {
        id,
        livemode: false,
        active: true,
        currency: 'cad',
        type: 'recurring',
        recurring: { interval: 'month', interval_count: 1 },
      }
    },
  },
  customers: {
    create: async (data, options) => {
      if (failure === 'stripe') throw Error('Stripe unavailable')
      if (!customers.has(options.idempotencyKey)) {
        customerCalls += 1
        customers.set(options.idempotencyKey, {
          id: 'cus_TestOwner',
          livemode: false,
          metadata: data.metadata,
        })
      }
      return customers.get(options.idempotencyKey)
    },
  },
  checkout: {
    sessions: {
      create: async (data, options) => {
        if (failure === 'stripe') throw Error('Stripe unavailable')
        const expected =
          data.mode === 'payment' ? 'price_PlusOneMonth' : 'price_PlusMonthly'
        assert.equal(data.line_items[0].price, expected)
        if (!sessions.has(options.idempotencyKey)) {
          sessionCalls += 1
          sessions.set(options.idempotencyKey, {
            id: 'cs_test_Synthetic',
            url: 'https://checkout.stripe.test/synthetic',
            livemode: false,
            metadata: data.metadata,
          })
        }
        return sessions.get(options.idempotencyKey)
      },
      retrieve: async (id) =>
        [...sessions.values()].find((session) => session.id === id),
    },
  },
}

const source = fs.readFileSync(
  path.join(root, 'lib/server/shop-billing-checkout.ts'),
  'utf8'
)
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: 1, target: 7, esModuleInterop: true },
}).outputText
const loaded = { exports: {} }
new Function('require', 'module', 'exports', compiled)(
  (name) => {
    if (name === '@/lib/listing-validation') return { ListingApiError }
    if (name === '@/lib/server/financial-capabilities-service')
      return {
        createTrustedFinancialClient: () => ({
          rpc: async (...args) => rpc(...args),
        }),
      }
    if (name === '@/lib/server/shop-billing-environment')
      return {
        shopBillingCheckoutConfiguration: () => ({
          platform: 'acct_Test',
          origin: 'http://localhost:3000',
          prices: { plus: 'price_PlusTest', pro: 'price_ProTest' },
          checkoutPrices: {
            auto_renew: {
              plus: 'price_PlusMonthly',
              pro: 'price_ProMonthly',
            },
            one_month: {
              plus: 'price_PlusOneMonth',
              pro: 'price_ProOneMonth',
            },
          },
        }),
      }
    if (name === '@/lib/server/shop-membership-repository')
      return {
        createShopMembershipRepository: () => ({
          getOwnMembership: async () => ({ revision }),
        }),
      }
    if (name === '@/lib/server/stripe-runtime')
      return { stripeRuntime: async () => ({ stripe }) }
    if (name === '@/lib/server/marketplace-auth')
      return { requireMarketplaceUser: async () => ({ id: 'owner' }) }
    if (name === '@/lib/supabase/server')
      return { createMarketplaceClient: () => ({}) }
    return require(name)
  },
  loaded,
  loaded.exports
)

async function main() {
  const input = {
    tier: 'plus',
    billingTerm: 'auto_renew',
    membershipRevision: 7,
    actionId,
  }
  const first = await loaded.exports.startShopBillingCheckout({}, input)
  const second = await loaded.exports.startShopBillingCheckout({}, input)
  assert.deepEqual(second, first)
  assert.equal(customerCalls, 1)
  assert.equal(sessionCalls, 1)
  assert.equal(priceCalls, 2, 'Price must be retrieved for each Checkout call')

  const oneMonth = {
    ...input,
    billingTerm: 'one_month',
    actionId: '80000000-0000-4000-8000-000000000008',
  }
  const oneMonthFirst = await loaded.exports.startShopBillingCheckout({}, oneMonth)
  const oneMonthRetry = await loaded.exports.startShopBillingCheckout({}, oneMonth)
  assert.deepEqual(oneMonthRetry, oneMonthFirst)
  assert.equal(customerCalls, 1, 'One-month reuses the owner-bound Customer')
  assert.equal(sessionCalls, 2, 'One-month Checkout is idempotent by action ID')
  assert.equal(priceCalls, 4, 'One-month Price is verified on every request')
  assert.equal(
    loaded.exports.checkoutModeForBillingTerm('one_month'),
    'payment'
  )
  assert.equal(
    loaded.exports.checkoutModeForBillingTerm('auto_renew'),
    'subscription'
  )
  assert.equal(
    loaded.exports.checkoutSessionPayload(
      'one_month',
      'cus_TestOwner',
      'price_PlusOneMonth',
      'owner',
      'http://localhost:3000'
    ).mode,
    'payment'
  )

  await assert.rejects(
    () =>
      loaded.exports.startShopBillingCheckout(
        {},
        {
          ...input,
          actionId: '20000000-0000-4000-8000-000000000002',
          membershipRevision: 6,
        }
      ),
    (error) => error instanceof ListingApiError && error.status === 409
  )
  await assert.rejects(
    () =>
      loaded.exports.startShopBillingCheckout(
        {},
        {
          ...input,
          actionId: '30000000-0000-4000-8000-000000000003',
          customerId: 'cus_Forged',
        }
      ),
    (error) => error instanceof ListingApiError && error.status === 400
  )
  failure = 'owner'
  await assert.rejects(
    () =>
      loaded.exports.startShopBillingCheckout(
        {},
        { ...input, actionId: '40000000-0000-4000-8000-000000000004' }
      ),
    (error) => error instanceof ListingApiError && error.status === 403
  )
  failure = 'database'
  await assert.rejects(
    () =>
      loaded.exports.startShopBillingCheckout(
        {},
        { ...input, actionId: '50000000-0000-4000-8000-000000000005' }
      ),
    (error) => error instanceof ListingApiError && error.status === 503
  )
  failure = 'existing'
  await assert.rejects(
    () =>
      loaded.exports.startShopBillingCheckout(
        {},
        { ...input, actionId: '60000000-0000-4000-8000-000000000006' }
      ),
    (error) => error instanceof ListingApiError && error.status === 409
  )
  failure = 'stripe'
  await assert.rejects(
    () =>
      loaded.exports.startShopBillingCheckout(
        {},
        {
          tier: 'plus',
          membershipRevision: revision,
          actionId: '70000000-0000-4000-8000-000000000007',
        }
      ),
    (error) => error instanceof Error
  )
  console.log(
    'PASS Shop Billing Checkout fixtures: term-specific Test prices/modes, forged fields, revision/owner/database failures, Stripe failure, and idempotent Checkout creation.'
  )
}
main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
