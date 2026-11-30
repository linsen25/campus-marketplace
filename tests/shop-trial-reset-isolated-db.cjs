// Development-only Trial reset verification. This is deliberately not an API,
// RPC, migration, or a mutation against a linked Supabase project. Each phase
// executes the existing native PostgreSQL B12 contract in a newly initialized,
// loopback-only temporary cluster. Discarding that cluster is the only reset.
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')

const test = 'tests/shop-membership-b12-db.cjs'

function runBaseline(label) {
  const result = spawnSync(process.execPath, [test], {
    cwd: process.cwd(),
    encoding: 'utf8',
    timeout: 180000,
    windowsHide: true,
    env: process.env,
  })
  assert.equal(
    result.status,
    0,
    `${label} isolated Trial baseline failed:\n${result.stderr || result.stdout}`
  )
  assert.match(
    result.stdout,
    /PASS Phase 1 Trial-first migrations:/,
    `${label} did not prove the verified Trial claim and server projection`
  )
  assert.match(
    result.stdout,
    /one Trial/,
    `${label} did not preserve the one-time Trial rule within its database`
  )
}

// First account/database lifecycle: Membership starts no-Shop, claims Trial,
// reads the server projection, and rejects a second action ID. B12 owns the
// cluster and terminates its PostgreSQL process when it returns.
runBaseline('first lifecycle')

// Exit Membership for local testing means beginning a new isolated cluster,
// not changing any prior Trial marker, term, command, Shop, Listing, Order, or
// Payment. This fresh baseline repeats the same real server-side lifecycle.
runBaseline('fresh lifecycle after isolated reset')

console.log(
  'PASS isolated Trial reset workflow: two independent temporary databases each enforce Claim -> Pro Trial projection -> one-time rejection; baseline recreation provides the next clean Claim cycle without mutating prior history.'
)
