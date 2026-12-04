const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

class ApiError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}

const baseRow = {
  id: '21111111-1111-4111-8111-111111111111',
  order_id: '21222222-2222-4222-8222-222222222222',
  buyer_id: '21333333-3333-4333-8333-333333333333',
  provider_platform: 'acct_TestPlatform',
  provider_operation_id: '21444444-4444-4444-8444-444444444444',
  provider_idempotency_key:
    'uu:test:acct_TestPlatform:order:21444444-4444-4444-8444-444444444444',
  provider_customer_ref: 'cus_Buyer',
  provider_instrument_ref: 'pm_Card',
  provider_seller_account_ref: 'acct_Seller',
  provider_amount_cents: 10825,
  provider_currency: 'CAD',
  provider_transfer_group: 'uu_order_21222222-2222-4222-8222-222222222222',
  provider_reference: null,
  provider_lease: '21555555-5555-4555-8555-555555555555',
  claimState: 'create',
  confirmable: true,
}

function intent(overrides = {}) {
  return {
    id: 'pi_Order',
    livemode: false,
    amount: 10825,
    currency: 'cad',
    customer: 'cus_Buyer',
    payment_method: 'pm_Card',
    on_behalf_of: null,
    transfer_data: null,
    application_fee_amount: null,
    transfer_group: baseRow.provider_transfer_group,
    metadata: {
      uu_order: baseRow.order_id,
      uu_attempt: baseRow.id,
      uu_kind: 'marketplace_order',
      uu_environment: 'staging',
      uu_seller_account: baseRow.provider_seller_account_ref,
      uu_funds_flow: 'platform_charge_separate_transfer_v1',
    },
    status: 'requires_confirmation',
    client_secret: 'pi_Order_secret_synthetic',
    ...overrides,
  }
}

function loadAdapter(state) {
  const file = path.resolve('lib/server/stripe-order-payment.ts')
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText
  const module = { exports: {} }
  const stripe = {
    accounts: {
      retrieve: async (id) =>
        id
          ? {
              id,
              charges_enabled: false,
              country: state.sellerCountry || 'CA',
              payouts_enabled: state.payoutsEnabled !== false,
              external_accounts: {
                data: state.noBank
                  ? []
                  : [
                      {
                        object: 'bank_account',
                        currency: 'cad',
                        default_for_currency: true,
                        status: state.bankStatus || 'new',
                      },
                    ],
              },
            }
          : {
              id: state.platformId || 'acct_TestPlatform',
              country: state.platformCountry || 'CA',
              charges_enabled: state.platformReady !== false,
            },
    },
    balance: {
      retrieve: async () => {
        state.balanceCalls = (state.balanceCalls || 0) + 1
        if (state.balanceError) throw new Error('Synthetic balance error')
        return state.balance || { livemode: false }
      },
    },
    v2: {
      core: {
        accounts: {
          retrieve: async (id, params) => {
            assert.deepEqual(params.include, [
              'configuration.recipient',
              'requirements',
              'identity',
            ])
            return {
              id,
              livemode: state.sellerLive === true,
              identity: {
                country: (state.sellerCountry || 'CA').toLowerCase(),
              },
              configuration: {
                recipient: {
                  capabilities: {
                    stripe_balance: {
                      stripe_transfers: {
                        status:
                          state.sellerReady === false ? 'inactive' : 'active',
                      },
                      payouts: {
                        status:
                          state.recipientPayouts === false
                            ? 'inactive'
                            : 'active',
                      },
                    },
                  },
                },
              },
              requirements: {
                summary: {
                  minimum_deadline: state.due ? { status: state.due } : null,
                },
              },
            }
          },
        },
      },
    },
    paymentIntents: {
      create: async (params, options) => {
        state.creates.push({ params, options })
        if (state.createError) throw state.createError
        return state.intent || intent()
      },
      retrieve: async (id) => {
        state.retrieves.push(id)
        return state.intent || intent({ id })
      },
    },
    paymentMethods: {
      retrieve: async (id) => ({
        id,
        livemode: false,
        type: 'card',
        customer: state.paymentCustomer || 'cus_Buyer',
        card: { exp_year: 2099, exp_month: 12 },
      }),
    },
  }
  const financial = {
    createTrustedFinancialClient: () => ({
      rpc: async (_name, args) => {
        state.rpc.push(args)
        const action = args.p_action
        if (state.rpcError?.action === action)
          return { data: null, error: state.rpcError.error }
        if (action === 'claim')
          return { data: state.claim || baseRow, error: null }
        if (action === 'bind')
          return {
            data: {
              ...baseRow,
              provider_reference: args.p_value.providerReference,
              confirmable: state.bindConfirmable !== false,
            },
            error: null,
          }
        if (action === 'read')
          return {
            data: {
              ...baseRow,
              provider_reference:
                state.readReference === undefined
                  ? (state.intent || intent()).id
                  : state.readReference,
              confirmable: state.readConfirmable !== false,
            },
            error: null,
          }
        return { data: null, error: null }
      },
    }),
  }
  new Function('require', 'module', 'exports', code)(
    (name) => {
      if (name === '@/lib/listing-validation')
        return { ListingApiError: ApiError }
      if (name === '@/lib/server/financial-capabilities-service')
        return financial
      if (name === '@/lib/server/stripe-runtime')
        return {
          stripeRuntime: async () => ({
            config: {
              platform: 'acct_TestPlatform',
              origin: 'http://localhost:3000',
              secretKey: 'sk_test_Synthetic',
              publishableKey: 'pk_test_Synthetic',
              ...state.configOverrides,
            },
            stripe,
          }),
        }
      return require(name)
    },
    module,
    module.exports
  )
  return module.exports
}

function state(overrides = {}) {
  return { creates: [], retrieves: [], rpc: [], ...overrides }
}

async function main() {
  const original = process.env.STRIPE_ORDER_PAYMENTS_ENABLED
  const localKeys = ['NODE_ENV', 'APP_ENV', 'UU_STRIPE_LOCAL_ORDER_TEST']
  const localOriginal = Object.fromEntries(
    localKeys.map((key) => [key, process.env[key]])
  )
  delete process.env.UU_STRIPE_LOCAL_ORDER_TEST
  try {
    delete process.env.STRIPE_ORDER_PAYMENTS_ENABLED
    assert.throws(
      () => loadAdapter(state()).assertStripeOrderPaymentsEnabled(),
      (error) => error.status === 503
    )
    process.env.STRIPE_ORDER_PAYMENTS_ENABLED = 'true'

    const source = fs.readFileSync('lib/server/stripe-order-payment.ts', 'utf8')
    const migration = fs.readFileSync(
      'supabase/migrations/202610200002_order_payment_intent_start.sql',
      'utf8'
    )
    const ui = fs.readFileSync(
      'components/payments/stripe-order-payment.tsx',
      'utf8'
    )
    const api = fs.readFileSync('pages/api/orders/[[...segments]].ts', 'utf8')

    const adapter = loadAdapter(state())
    const params = adapter.buildOrderPaymentIntentParams(baseRow)
    assert.equal(params.amount, 10825)
    assert.equal(params.currency, 'cad')
    assert.equal(params.customer, 'cus_Buyer')
    assert.equal(params.payment_method, 'pm_Card')
    assert.deepEqual(params.allowed_payment_method_types, ['card'])
    assert.equal(params.capture_method, 'automatic')
    assert.equal(params.confirmation_method, 'automatic')
    assert.equal(params.confirm, false)
    assert(!('on_behalf_of' in params))
    assert.equal(params.metadata.uu_seller_account, 'acct_Seller')
    assert.equal(
      params.metadata.uu_funds_flow,
      'platform_charge_separate_transfer_v1'
    )
    assert.equal(params.transfer_group, baseRow.provider_transfer_group)
    assert(!('transfer_data' in params))
    assert(!('application_fee_amount' in params))
    assert.deepEqual(Object.keys(params.metadata).sort(), [
      'uu_attempt',
      'uu_environment',
      'uu_funds_flow',
      'uu_kind',
      'uu_order',
      'uu_seller_account',
    ])
    assert.throws(() =>
      adapter.buildOrderPaymentIntentParams({
        ...baseRow,
        provider_currency: 'USD',
      })
    )
    assert.throws(() =>
      adapter.buildOrderPaymentIntentParams({
        ...baseRow,
        provider_amount_cents: 1.5,
      })
    )

    const happy = state()
    const result = await loadAdapter(happy).prepareOrderPaymentConfirmation(
      baseRow.id,
      baseRow.buyer_id
    )
    assert.equal(happy.creates.length, 1)
    assert.equal(
      happy.creates[0].options.idempotencyKey,
      baseRow.provider_idempotency_key
    )
    assert.deepEqual(
      happy.rpc.map((entry) => entry.p_action),
      ['claim', 'bind', 'read']
    )
    assert.equal(result.nextAction, 'confirm')
    assert.equal(result.paymentIntentId, 'pi_Order')

    const bound = state({
      claim: {
        ...baseRow,
        provider_reference: 'pi_Existing',
        claimState: 'bound',
      },
      intent: intent({ id: 'pi_Existing' }),
    })
    await loadAdapter(bound).prepareOrderPaymentConfirmation(
      baseRow.id,
      baseRow.buyer_id
    )
    assert.equal(bound.creates.length, 0)
    assert.deepEqual(bound.retrieves, ['pi_Existing'])

    for (const [claimState, status] of [
      ['in_progress', 409],
      ['reconcile', 503],
    ]) {
      const blocked = state({ claim: { ...baseRow, claimState } })
      await assert.rejects(
        () =>
          loadAdapter(blocked).prepareOrderPaymentConfirmation(
            baseRow.id,
            baseRow.buyer_id
          ),
        (error) => error.status === status
      )
      assert.equal(blocked.creates.length, 0)
    }

    const timeout = state({ createError: new Error('synthetic timeout') })
    await assert.rejects(() =>
      loadAdapter(timeout).prepareOrderPaymentConfirmation(
        baseRow.id,
        baseRow.buyer_id
      )
    )
    assert.equal(timeout.creates.length, 1)
    assert.equal(
      timeout.rpc.some((entry) => entry.p_action === 'bind'),
      false
    )

    const bindFailure = state({
      rpcError: { action: 'bind', error: { code: '40001' } },
    })
    await assert.rejects(() =>
      loadAdapter(bindFailure).prepareOrderPaymentConfirmation(
        baseRow.id,
        baseRow.buyer_id
      )
    )
    assert.equal(
      bindFailure.creates[0].options.idempotencyKey,
      baseRow.provider_idempotency_key
    )

    for (const overrides of [
      { amount: 10826 },
      { customer: 'cus_Other' },
      { payment_method: 'pm_Other' },
      { on_behalf_of: 'acct_Other' },
      { transfer_data: { destination: 'acct_Seller' } },
      { application_fee_amount: 100 },
      { metadata: { ...intent().metadata, uu_seller_account: 'acct_Other' } },
      { metadata: { ...intent().metadata, uu_seller_account: undefined } },
      { metadata: { ...intent().metadata, uu_funds_flow: 'wrong' } },
      { transfer_group: 'wrong' },
      { livemode: true },
    ]) {
      const mismatch = state({ intent: intent(overrides) })
      await assert.rejects(() =>
        loadAdapter(mismatch).prepareOrderPaymentConfirmation(
          baseRow.id,
          baseRow.buyer_id
        )
      )
      assert.equal(
        mismatch.rpc.some((entry) => entry.p_action === 'bind'),
        false
      )
    }

    for (const blocked of [
      { sellerReady: false },
      { recipientPayouts: false },
      { payoutsEnabled: false },
      { noBank: true },
      { bankStatus: 'errored' },
      { due: 'currently_due' },
      { due: 'past_due' },
      { sellerCountry: 'US' },
      { sellerLive: true },
    ]) {
      const notReady = state(blocked)
      await assert.rejects(
        () =>
          loadAdapter(notReady).prepareOrderPaymentConfirmation(
            baseRow.id,
            baseRow.buyer_id
          ),
        (error) => error.status === 409
      )
      assert.equal(notReady.creates.length, 0)
    }
    const platformBlocked = state({ platformReady: false })
    await assert.rejects(
      () =>
        loadAdapter(platformBlocked).prepareOrderPaymentConfirmation(
          baseRow.id,
          baseRow.buyer_id
        ),
      (error) => error.status === 503
    )
    assert.equal(platformBlocked.creates.length, 0)
    assert.equal(platformBlocked.rpc.length, 0)

    // A successful provider-only Sandbox probe proved that the live readiness
    // flag can be false. Only explicit local test mode with test balance is allowed.
    process.env.NODE_ENV = 'development'
    process.env.APP_ENV = 'uu'
    process.env.UU_STRIPE_LOCAL_ORDER_TEST = 'true'
    const local = state({ platformReady: false })
    await loadAdapter(local).prepareOrderPaymentConfirmation(
      baseRow.id,
      baseRow.buyer_id
    )
    assert.equal(local.balanceCalls, 1)
    assert.equal(local.creates.length, 1)
    for (const overrides of [
      { balance: { livemode: true } },
      { balance: {} },
      { balanceError: true },
      { platformId: 'acct_Other' },
      { platformCountry: 'US' },
      { configOverrides: { origin: 'https://example.com' } },
      { configOverrides: { secretKey: 'sk_live_Synthetic' } },
      { configOverrides: { publishableKey: 'pk_live_Synthetic' } },
    ]) {
      const blocked = state({ platformReady: false, ...overrides })
      await assert.rejects(() =>
        loadAdapter(blocked).prepareOrderPaymentConfirmation(
          baseRow.id,
          baseRow.buyer_id
        )
      )
      assert.equal(blocked.creates.length, 0)
      assert.equal(blocked.rpc.length, 0)
    }
    for (const [key, invalid] of [
      ['NODE_ENV', 'production'],
      ['APP_ENV', 'other'],
      ['UU_STRIPE_LOCAL_ORDER_TEST', 'false'],
    ]) {
      const previous = process.env[key]
      process.env[key] = invalid
      const blocked = state({ platformReady: false })
      await assert.rejects(
        () =>
          loadAdapter(blocked).prepareOrderPaymentConfirmation(
            baseRow.id,
            baseRow.buyer_id
          ),
        (error) => error.status === 503
      )
      assert.equal(blocked.creates.length, 0)
      assert.equal(blocked.rpc.length, 0)
      assert.equal(blocked.balanceCalls, undefined)
      process.env[key] = previous
    }
    const localSellerBlocked = state({
      platformReady: false,
      sellerReady: false,
    })
    await assert.rejects(
      () =>
        loadAdapter(localSellerBlocked).prepareOrderPaymentConfirmation(
          baseRow.id,
          baseRow.buyer_id
        ),
      (error) => error.status === 409
    )
    assert.equal(localSellerBlocked.creates.length, 0)
    delete process.env.UU_STRIPE_LOCAL_ORDER_TEST
    console.log(
      'PASS explicit local Sandbox balance proof; production, wrong platform, live balance, credentials and seller rejection preserved'
    )

    const wrongCustomer = state({ paymentCustomer: 'cus_Other' })
    await assert.rejects(
      () =>
        loadAdapter(wrongCustomer).prepareOrderPaymentConfirmation(
          baseRow.id,
          baseRow.buyer_id
        ),
      (error) => error.status === 409
    )
    assert.equal(wrongCustomer.creates.length, 0)

    const succeeded = state({ intent: intent({ status: 'succeeded' }) })
    const reconcile = await loadAdapter(
      succeeded
    ).prepareOrderPaymentConfirmation(baseRow.id, baseRow.buyer_id)
    assert.equal(reconcile.nextAction, 'reconcile')
    assert.equal('clientSecret' in reconcile, false)

    assert(source.includes('STRIPE_ORDER_PAYMENTS_ENABLED'))
    assert(!source.includes('.transfers.create('))
    assert(!source.includes('.refunds.create('))
    assert(!source.includes('.payouts.create('))
    assert(
      migration.includes(
        "marketplace_private.payment_mode(o.terms_snapshot->'terms')='uu_pay'"
      )
    )
    assert(migration.includes("provider_amount_cents=(m->>'total')::bigint"))
    assert(migration.includes('provider_reference_unique'))
    assert(migration.includes("source','order_payment_attempt'"))
    assert(
      migration.includes(
        'grant execute on function public.marketplace_order_payment_provider'
      )
    )
    assert(migration.includes('to service_role'))
    assert(
      !migration.includes(
        'grant execute on function public.marketplace_order_payment_provider(text,uuid,uuid,text,uuid,jsonb) to authenticated'
      )
    )
    assert(ui.includes('stripe.confirmCardPayment(clientSecret)'))
    assert(ui.includes('checkout cannot replace'))
    assert(!ui.includes('<PaymentElement'))
    assert(!ui.includes("paymentStatus: 'paid'"))
    assert(api.includes('requireSameOriginWrite(req)'))
    console.log(
      'PASS B21 default-off gate, server-derived PaymentIntent contract, idempotent create/reuse/recovery, mismatch rejection, no money movement, and Buyer confirmation authority boundary'
    )
  } finally {
    for (const key of localKeys) {
      if (localOriginal[key] === undefined) delete process.env[key]
      else process.env[key] = localOriginal[key]
    }
    if (original === undefined) delete process.env.STRIPE_ORDER_PAYMENTS_ENABLED
    else process.env.STRIPE_ORDER_PAYMENTS_ENABLED = original
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
