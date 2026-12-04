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
let wrongAmount
let stripeFailureCalls = 0
const fixturePrices = {
  price_PlusMonthly: { amount: 199, term: 'auto_renew' },
  price_PlusOneMonth: { amount: 299, term: 'one_month' },
  price_ProMonthly: { amount: 499, term: 'auto_renew' },
  price_ProOneMonth: { amount: 599, term: 'one_month' },
}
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
      const fixture = fixturePrices[id]
      assert.ok(fixture, 'Unexpected fixture Price')
      const recurring = fixture.term === 'auto_renew'
      return {
        id,
        livemode: false,
        active: true,
        currency: 'cad',
        unit_amount: wrongAmount === undefined ? fixture.amount : wrongAmount,
        type: recurring ? 'recurring' : 'one_time',
        recurring: recurring ? { interval: 'month', interval_count: 1 } : null,
      }
    },
  },
  customers: {
    create: async (data, options) => {
      if (failure === 'stripe') {
        stripeFailureCalls += 1
        throw Error('Stripe unavailable')
      }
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
        if (failure === 'stripe') {
          stripeFailureCalls += 1
          throw Error('Stripe unavailable')
        }
        const fixture = fixturePrices[data.line_items[0].price]
        assert.ok(fixture)
        assert.equal(data.mode, fixture.term === 'one_month' ? 'payment' : 'subscription')
        if (!sessions.has(options.idempotencyKey)) {
          sessionCalls += 1
          sessions.set(options.idempotencyKey, {
            id: `cs_test_Synthetic${sessions.size + 1}`,
            url: `https://checkout.stripe.test/synthetic${sessions.size + 1}`,
            fixturePriceId: data.line_items[0].price,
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

const priceModule = { exports: {} }
new Function('module', 'exports', ts.transpileModule(
  fs.readFileSync(path.join(root, 'lib/shop-plan-prices.ts'), 'utf8'),
  { compilerOptions: { module: 1, target: 7 } }
).outputText)(priceModule, priceModule.exports)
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
    if (name === '@/lib/shop-plan-prices') return priceModule.exports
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
  assert.notEqual(first.checkoutUrl, oneMonthFirst.checkoutUrl)
  for (const [term, expected, id] of [
    ['auto_renew', 'price_ProMonthly', '90000000-0000-4000-8000-000000000009'],
    ['one_month', 'price_ProOneMonth', 'a0000000-0000-4000-8000-00000000000a'],
  ]) {
    const request = { ...input, tier: 'pro', billingTerm: term, actionId: id }
    const result = await loaded.exports.startShopBillingCheckout({}, request)
    const retry = await loaded.exports.startShopBillingCheckout({}, request)
    assert.deepEqual(retry, result)
    assert.equal([...sessions.values()].find(row => row.url === result.checkoutUrl).fixturePriceId, expected)
  }
  for (const [index, amount] of [0, 9999, null].entries()) {
    wrongAmount = amount
    const before = sessionCalls
    await assert.rejects(
      () => loaded.exports.startShopBillingCheckout({}, {
        ...input, actionId: `b0000000-0000-4000-8000-00000000000${index}`,
      }),
      error => error instanceof ListingApiError && error.status === 503
    )
    assert.equal(sessionCalls, before, 'Mismatched amount must not create a session')
  }
  wrongAmount = undefined
  console.log('PASS four term/tier prices and rejection of mismatched or absent amounts')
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
          billingTerm: 'auto_renew',
          membershipRevision: revision,
          actionId: '70000000-0000-4000-8000-000000000007',
        }
      ),
    (error) => error instanceof Error && !(error instanceof ListingApiError) && error.message === 'Stripe unavailable'
  )
  assert.equal(stripeFailureCalls, 1, 'The failure must reach the mocked Stripe provider')
  console.log(
    'PASS Shop Billing Checkout fixtures: term-specific Test prices/modes, forged fields, revision/owner/database failures, Stripe failure, and idempotent Checkout creation.'
  )
}
main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
