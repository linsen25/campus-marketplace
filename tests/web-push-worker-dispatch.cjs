'use strict'
const assert = require('node:assert/strict')
const { dispatch, URL } = require('../scripts/web-push-worker-dispatch.cjs')
const token = 'x'.repeat(43)
const counts = { sent: 0, retry: 0, gone: 0, permanent: 0, skipped: 0, stale: 0 }
let n = 0
const response = (body, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
async function run() {
  for (const invalid of [undefined, '', 'x'.repeat(32), 'x'.repeat(44), token + '\n', 'a b'.repeat(14) + 'a']) {
    const r = await dispatch({ token: invalid, fetchImpl: async () => { throw new Error('must not call') } })
    assert.deepEqual(r, { ok: false, reason: 'invalid_configuration' }); n++
  }
  let calls = 0
  const r = await dispatch({ token, fetchImpl: async (url, init) => {
    calls++
    assert.equal(url, URL)
    assert.equal(URL, 'https://uqhyjpjiznpgomuizfqe.supabase.co/functions/v1/notification-push-worker')
    assert.equal(init.method, 'POST'); assert.equal(init.redirect, 'error')
    assert.equal(init.cache, 'no-store'); assert.equal(init.body, '{}')
    assert.equal(init.headers.Authorization, `Bearer ${token}`)
    assert.ok(init.signal instanceof AbortSignal)
    return response(counts)
  } })
  assert.equal(calls, 1); assert.equal(r.ok, true); assert.deepEqual(r.counts, counts); n++
  for (const k of ['sent', 'retry', 'gone', 'permanent', 'skipped']) {
    const rr = await dispatch({ token, fetchImpl: async () => response({ ...counts, [k]: 3 }) })
    assert.equal(rr.ok, true); assert.equal(rr.counts[k], 3); n++
  }
  const stale = await dispatch({ token, fetchImpl: async () => response({ ...counts, stale: 1 }) })
  assert.equal(stale.ok, false); assert.equal(stale.reason, 'stale_receipt'); n++
  for (const bad of [null, [], {}, { ...counts, sent: 4 }, { ...counts, sent: 2, retry: 2 }, { ...counts, gone: -1 }, { ...counts, retry: 0.5 }, { ...counts, sent: '1' }, { ...counts, secret: token }, 'not-json', 'x'.repeat(2049)]) {
    const rr = await dispatch({ token, fetchImpl: async () => response(bad) })
    assert.deepEqual(rr, { ok: false, reason: 'invalid_receipt' }); n++
  }
  for (const status of [400, 401, 403, 429, 500, 503]) {
    let count = 0
    const rr = await dispatch({ token, fetchImpl: async () => { count++; return response(token, status) } })
    assert.equal(count, 1); assert.deepEqual(rr, { ok: false, reason: 'http_failure', status }); n++
  }
  let failures = 0
  const unknown = await dispatch({ token, fetchImpl: async () => { failures++; throw new Error(token) } })
  assert.equal(failures, 1); assert.deepEqual(unknown, { ok: false, reason: 'transport_outcome_unknown' }); n++
  const signal = AbortSignal.abort()
  const aborted = await dispatch({ token, signal, fetchImpl: async (_, init) => { assert.equal(init.signal, signal); throw signal.reason } })
  assert.deepEqual(aborted, { ok: false, reason: 'transport_outcome_unknown' }); n++
  console.log(`PASS ${n} WebPush external scheduler mock contracts; no network`)
}
run().catch(() => { console.error('FAIL scheduler contract'); process.exitCode = 1 })
