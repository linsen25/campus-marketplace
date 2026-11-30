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
  path.join(__dirname, '..', 'lib/server/shop-billing-retry-worker.ts'),
  'utf8'
)
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: 1, target: 7, esModuleInterop: true },
}).outputText
let enabled = true
let rows = [{ provider_event_id: 'evt_RetryOne' }, { provider_event_id: 'evt_RetryTwo' }]
let rpcFailure = false
const processed = []
const loaded = { exports: {} }
new Function('require', 'module', 'exports', compiled)(
  (name) => {
    if (name === '@/lib/listing-validation') return { ListingApiError }
    if (name === '@/lib/server/financial-capabilities-service')
      return {
        createTrustedFinancialClient: () => ({
          rpc: async () =>
            rpcFailure ? { data: null, error: { code: 'XX000' } } : { data: rows, error: null },
        }),
      }
    if (name === '@/lib/server/shop-billing-environment')
      return {
        shopBillingRetryWorkerEnabled: () => enabled,
        shopBillingWebhookConfiguration: () => ({ platform: 'acct_Test' }),
      }
    if (name === '@/lib/server/shop-billing-webhook')
      return {
        processShopBillingWebhookEvent: async (id) => {
          if (id === 'evt_RetryTwo' && processed.includes(id)) return
          processed.push(id)
        },
      }
    return require(name)
  },
  loaded,
  loaded.exports
)

async function main() {
  assert.deepEqual(await loaded.exports.drainShopBillingWebhookRetries(), { processed: 2 })
  // The database claim lease decides whether a duplicate worker sees work.
  rows = []
  assert.deepEqual(await loaded.exports.drainShopBillingWebhookRetries(), { processed: 0 })
  rpcFailure = true
  await assert.rejects(() => loaded.exports.drainShopBillingWebhookRetries())
  rpcFailure = false
  enabled = false
  await assert.rejects(() => loaded.exports.drainShopBillingWebhookRetries())
  console.log(
    'PASS Shop Billing retry worker fixtures: due-event draining, duplicate no-op, retry-store failure, and closed feature gate.'
  )
}
main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
