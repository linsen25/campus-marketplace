const assert = require('node:assert/strict')
const fs = require('node:fs')

const migration = fs.readFileSync(
  'supabase/migrations/20261130023506_uwo_verification_public_wrappers.sql',
  'utf8'
)
const service = fs.readFileSync('lib/server/uwo-verification.ts', 'utf8')

for (const name of [
  'marketplace_uwo_verification_status',
  'marketplace_uwo_verification_begin',
  'marketplace_uwo_verification_complete',
]) {
  assert.match(migration, new RegExp(`function public\\.${name}`))
  assert.match(migration, new RegExp(`revoke all on function public\\.${name}`))
  assert.match(
    migration,
    new RegExp(`grant execute on function public\\.${name}`)
  )
}
assert.match(migration, /security invoker/g)
assert.match(migration, /set search_path = ''/g)
assert.match(migration, /to service_role/g)
assert.doesNotMatch(migration, /grant execute[\s\S]*to anon/i)
assert.doesNotMatch(migration, /grant execute[\s\S]*to authenticated/i)
assert.match(service, /auth\.getUser\(\)/g)
assert.match(service, /marketplace_uwo_verification_status/)
assert.match(service, /marketplace_uwo_verification_begin/)
assert.match(service, /marketplace_uwo_verification_complete/)
assert.doesNotMatch(service, /\.schema\('marketplace_private'\)/)
assert.match(service, /Date\.now\(\) \+ 10 \* 60 \* 1000/)
assert.match(service, /randomInt\(100000, 1000000\)/)

console.log(
  'PASS UWO wrapper static contract: service-authenticated public invoker RPCs only.'
)
