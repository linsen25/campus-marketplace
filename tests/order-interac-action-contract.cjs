// Client action contracts only: no hosted APIs, database, or financial writes.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

const calls = []
const source = fs.readFileSync(path.resolve('lib/order-flow-api.ts'), 'utf8')
const loadedModule = { exports: {} }
const code = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2020,
  },
}).outputText
new Function('require', 'module', 'exports', code)(
  (name) => {
    if (name === '@/lib/listings-api')
      return {
        marketplaceRequest: async (...args) => {
          calls.push(args)
          return {}
        },
      }
    if (name === '@/lib/handoff')
      return {
        HandoffError: class HandoffError extends Error {},
        handoffMessages: {},
      }
    return require(name)
  },
  loadedModule,
  loadedModule.exports
)

const { actOnOrderFlow, canActOnOrderFlow, orderFlowActionUsesClientActionId } =
  loadedModule.exports
const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

assert.equal(canActOnOrderFlow('buyer', 'report-interac-payment'), true)
assert.equal(canActOnOrderFlow('seller', 'report-interac-payment'), false)
assert.equal(canActOnOrderFlow('seller', 'confirm-interac-receipt'), true)
assert.equal(canActOnOrderFlow('buyer', 'confirm-interac-receipt'), false)
assert.equal(orderFlowActionUsesClientActionId('report-interac-payment'), false)
assert.equal(
  orderFlowActionUsesClientActionId('confirm-interac-receipt'),
  false
)
assert.equal(orderFlowActionUsesClientActionId('confirm-exchange'), true)
;(async () => {
  await actOnOrderFlow(id, 'report-interac-payment', { reference: 'fixture' })
  await actOnOrderFlow(id, 'confirm-interac-receipt', {})
  assert.deepEqual(calls, [
    [
      `/api/order-domain/${id}/report-interac-payment`,
      'POST',
      { reference: 'fixture' },
    ],
    [`/api/order-domain/${id}/confirm-interac-receipt`, 'POST', {}],
  ])
  console.log(
    'PASS Interac action roles, payload contracts, and client transport; no network'
  )
})().catch((error) => {
  console.error(error)
  process.exit(1)
})
