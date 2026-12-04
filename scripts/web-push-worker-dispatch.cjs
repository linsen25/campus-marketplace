'use strict'

// One bounded invocation for an external, always-on scheduler. No retries,
// recipient selectors, provider credentials, or arbitrary destination URLs.
const URL = 'https://uqhyjpjiznpgomuizfqe.supabase.co/functions/v1/notification-push-worker'
const KEYS = ['gone', 'permanent', 'retry', 'sent', 'skipped', 'stale']
const MAX_BODY = 2048
const TIMEOUT_MS = 115000

async function boundedJson(response) {
  if (!response.body || typeof response.body.getReader !== 'function') throw new Error('body')
  const reader = response.body.getReader()
  const chunks = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_BODY) throw new Error('length')
      chunks.push(Buffer.from(value))
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } finally {
    // Do not wait indefinitely for an untrusted stream's cancellation.
    reader.cancel().catch(() => {})
  }
}

async function dispatch({ token, fetchImpl = globalThis.fetch, signal } = {}) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token))
    return { ok: false, reason: 'invalid_configuration' }
  if (typeof fetchImpl !== 'function') return { ok: false, reason: 'runtime_unavailable' }
  let response
  try {
    response = await fetchImpl(URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: '{}',
      redirect: 'error',
      cache: 'no-store',
      signal: signal || AbortSignal.timeout(TIMEOUT_MS),
    })
    if (response.status !== 200) {
      response.body?.cancel().catch(() => {})
      return { ok: false, reason: 'http_failure', status: Number.isInteger(response.status) ? response.status : null }
    }
    let value
    try { value = await boundedJson(response) } catch { return { ok: false, reason: 'invalid_receipt' } }
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        Object.keys(value).sort().join(',') !== KEYS.join(',') ||
        KEYS.some(key => !Number.isInteger(value[key]) || value[key] < 0 || value[key] > 3) ||
        KEYS.reduce((n, key) => n + value[key], 0) > 3) {
      return { ok: false, reason: 'invalid_receipt' }
    }
    const counts = Object.fromEntries(KEYS.map(key => [key, value[key]]))
    // Stale means a lease receipt did not apply; do not report a clean run.
    return { ok: counts.stale === 0, ...(counts.stale ? { reason: 'stale_receipt' } : {}), counts }
  } catch {
    // A timed-out request might already have been applied. Never retry here.
    return { ok: false, reason: 'transport_outcome_unknown' }
  }
}

async function main() {
  if (process.argv.length !== 2) {
    console.log(JSON.stringify({ ok: false, reason: 'unexpected_arguments' }))
    process.exitCode = 2
    return
  }
  const result = await dispatch({ token: process.env.UU_WEB_PUSH_WORKER_TOKEN })
  console.log(JSON.stringify(result))
  process.exitCode = result.ok ? 0 : 2
}

if (require.main === module) main().catch(() => {
  console.log(JSON.stringify({ ok: false, reason: 'unexpected_failure' }))
  process.exitCode = 2
})
module.exports = { dispatch, URL }
