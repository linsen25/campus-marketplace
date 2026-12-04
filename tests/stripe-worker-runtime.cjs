// Offline runtime contract. No Stripe SDK, environment files, network or DB.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const source = fs.readFileSync(path.join(__dirname, '../lib/server/stripe-worker-runtime.ts'), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, strict: true } }).outputText
const moduleObject = { exports: {} }
new Function('module', 'exports', compiled)(moduleObject, moduleObject.exports)
const { runStripeWorkerRuntime } = moduleObject.exports
const RUN = '11111111-1111-4111-8111-111111111111'
const TOKEN = '22222222-2222-4222-8222-222222222222'
const WALL = Date.parse('2026-12-04T00:00:00Z')
const receipt = (ms = 600000) => ({ acquired: true, runId: RUN, token: TOKEN, leaseUntil: new Date(WALL + ms).toISOString() })
const keys = ['budgetInterrupted','errorCodes','needsAttentionCount','phases','processedCount','retryCount','skippedDueToLease','status'].sort()
function harness({ start = receipt(), finish = null, startError = false, finishError = false, enabled = true, budgetMs = 1000, acquisitionMs = 0, phases = {} } = {}) {
  let elapsed = 0
  const calls = []
  const options = { platform: 'acct_Platform', enabled, budgetMs, clock: { wall: () => WALL + elapsed, monotonic: () => elapsed }, phases: { setup: async () => {}, orderPayments: async () => {}, orderRefunds: null, ...phases },
    rpc: async (name, args) => {
      assert.equal(name, 'marketplace_worker_observability')
      assert.equal(args.p_worker, 'stripe_worker')
      assert.equal(args.p_platform, 'acct_Platform')
      calls.push(args)
      if (args.p_action === 'start') {
        assert.equal(args.p_token, null)
        assert.deepEqual(args.p_value, { enabled, stage: 'dispatch' })
        elapsed += acquisitionMs
        if (startError) return { data: null, error: 'private provider error' }
        return { data: start, error: null }
      }
      assert.equal(args.p_action, 'finish')
      assert.equal(args.p_token, TOKEN)
      assert.deepEqual(Object.keys(args.p_value).sort(), keys)
      if (finishError) return { data: null, error: 'private provider error' }
      return { data: finish || { runId: RUN, status: args.p_value.status, completedAt: new Date(WALL + elapsed).toISOString() }, error: null }
    },
  }
  return { options, calls, advance: ms => { elapsed += ms } }
}
async function main() {
  let invoked = 0
  const missing = harness({ phases: { setup: null } })
  await assert.rejects(runStripeWorkerRuntime(missing.options), /Required worker phase adapter/)
  assert.equal(missing.calls.length, 0)
  console.log('PASS missing required adapter blocks before acquisition')
  const never = async () => { invoked++ }
  let h = harness({ start: { acquired: false, status: 'busy', runId: RUN }, phases: { setup: never } })
  assert.deepEqual(await runStripeWorkerRuntime(h.options), { runId: RUN, status: 'busy', skippedDueToLease: true })
  assert.equal(h.calls.length, 1); assert.equal(invoked, 0)
  console.log('PASS busy lease performs no work or finish')
  h = harness({ startError: true, phases: { setup: never } })
  await assert.rejects(runStripeWorkerRuntime(h.options), /start receipt unavailable/)
  assert.equal(invoked, 0); assert.equal(h.calls.length, 1)
  h = harness({ start: { ...receipt(), token: 'bad' }, phases: { setup: never } })
  await assert.rejects(runStripeWorkerRuntime(h.options), /Invalid worker runtime receipt/)
  assert.equal(invoked, 0)
  console.log('PASS failed or malformed acquisition blocks execution')
  h = harness({ enabled: false, phases: { setup: never } })
  assert.equal((await runStripeWorkerRuntime(h.options)).status, 'disabled'); assert.equal(invoked, 0)
  h = harness({ phases: { setup: async c => assert.equal(c.canStartWork(), true) } })
  assert.equal((await runStripeWorkerRuntime(h.options)).status, 'idle')
  console.log('PASS disabled and idle are distinct')
  const order = []
  h = harness({ phases: {
    setup: async c => { order.push('setup'); c.record('processed', 2) },
    orderPayments: async c => { order.push('payments'); c.record('processed'); c.record('recovered'); c.record('pending') },
  } })
  const success = await runStripeWorkerRuntime(h.options)
  assert.equal(success.status, 'completed'); assert.equal(success.processedCount, 3)
  assert.equal(success.phases.orderPayments.recovered, 1); assert.equal(success.phases.orderRefunds.state, 'disabled')
  assert.deepEqual(order, ['setup','payments']); assert.equal(h.calls.length, 2)
  assert.ok(!JSON.stringify(success).includes(TOKEN))
  console.log('PASS sequential phases, exact confirmed counts and no lease token in result')
  h = harness({ phases: { setup: async c => { c.record('retried', 2); c.record('needsAttention'); c.markOutcomeUnknown() } } })
  const degraded = await runStripeWorkerRuntime(h.options)
  assert.equal(degraded.status, 'degraded'); assert.equal(degraded.retryCount, 2); assert.equal(degraded.needsAttentionCount, 1)
  assert.equal(degraded.phases.setup.countsComplete, false); assert.ok(degraded.errorCodes.includes('outcome_unknown'))
  console.log('PASS retry, attention and uncertain outcomes not reported as idle')
  h = harness({ phases: { setup: async c => { c.record('processed'); h.advance(1000); assert.equal(c.canStartWork(), false); assert.equal(c.canStartWork(), false) }, orderPayments: never } })
  const cutoff = await runStripeWorkerRuntime(h.options)
  assert.equal(cutoff.status, 'degraded'); assert.equal(cutoff.budgetInterrupted, true); assert.equal(cutoff.processedCount, 1)
  assert.equal(cutoff.phases.setup.state, 'budget_interrupted'); assert.equal(cutoff.phases.orderPayments.state, 'not_started'); assert.equal(invoked, 0)
  h = harness({ start: receipt(80000), phases: { setup: never } })
  assert.equal((await runStripeWorkerRuntime(h.options)).budgetInterrupted, true); assert.equal(invoked, 0)
  h = harness({ acquisitionMs: 1000, phases: { setup: never } })
  assert.equal((await runStripeWorkerRuntime(h.options)).budgetInterrupted, true); assert.equal(invoked, 0)
  console.log('PASS cooperative budget, lease reserve and acquisition latency')
  h = harness({ phases: { setup: async c => { c.record('processed', 3); throw new Error('private secret error') }, orderPayments: never } })
  const failure = await runStripeWorkerRuntime(h.options)
  assert.equal(failure.status, 'failed'); assert.equal(failure.processedCount, 3); assert.equal(failure.phases.setup.countsComplete, false)
  assert.ok(failure.errorCodes.includes('setup_failed')); assert.ok(!JSON.stringify(failure).includes('private secret error')); assert.equal(invoked, 0)
  console.log('PASS failure preserves confirmed partial counts and stops later phases')
  let release
  let phaseStarted
  const started = new Promise(resolve => { phaseStarted = resolve })
  h = harness({ phases: { setup: async c => { phaseStarted(); await new Promise(resolve => { release = resolve }); c.record('processed') } } })
  const running = runStripeWorkerRuntime(h.options)
  await started; h.advance(5000); assert.equal(h.calls.length, 1); release()
  const late = await running
  assert.equal(late.budgetInterrupted, true); assert.equal(late.processedCount, 1); assert.equal(h.calls.length, 2)
  console.log('PASS no premature lease release while a phase is in flight')
  h = harness({ phases: { setup: async () => { h.advance(600000) } } })
  await assert.rejects(runStripeWorkerRuntime(h.options), /lease expired/); assert.equal(h.calls.length, 1)
  h = harness({ finishError: true }); await assert.rejects(runStripeWorkerRuntime(h.options), /finish receipt unavailable/)
  h = harness({ finish: { runId: RUN, status: 'completed', completedAt: new Date(WALL).toISOString() } }); await assert.rejects(runStripeWorkerRuntime(h.options), /Invalid worker runtime completion receipt/)
  console.log('PASS expired lease and failed/mismatched finish cannot return success')
  h = harness({ phases: { setup: async c => c.record('processed', -1) } }); assert.equal((await runStripeWorkerRuntime(h.options)).status, 'failed')
  let lateControl
  h = harness({ phases: { setup: async c => { lateControl = c } } }); await runStripeWorkerRuntime(h.options)
  assert.throws(() => lateControl.record('processed'), /no longer active/)
  console.log('PASS invalid counters and late recording rejected')
  console.log('PASS isolated runtime controller contracts (mock RPC only; not integrated)')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
