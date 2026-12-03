const fs = require('fs')
const assert = require('assert')

const read = (file) => fs.readFileSync(file, 'utf8')
const migration = read(
  'supabase/migrations/20261203030000_admin_shop_user_moderation.sql'
)
const api = read('pages/api/admin/subject-moderation.ts')
const ui = read('components/admin/admin-subject-moderation.tsx')
const types = read('lib/admin-subject-moderation.ts')
const audit = read('lib/admin-audit.ts')

for (const needle of [
  'admin_shop_moderation_states',
  'admin_transaction_restriction_states',
  'marketplace_admin_subject_moderation_status',
  'marketplace_admin_moderate_subject',
  'marketplace_private.admin_transaction_restricted',
  'for update',
  "'shop_paused'",
  "'transaction_restricted'",
])
  assert(migration.includes(needle), `missing migration contract: ${needle}`)
assert(
  migration.includes('before insert or update on public.listings'),
  'restricted seller publication/edit guard is missing'
)
assert(
  migration.includes('for key share'),
  'Shop transaction serialization lock is missing'
)
assert(
  api.includes('requireSameOriginWrite') && api.includes('requireAdminUser'),
  'admin API must use authenticated same-origin guard'
)
assert(
  ui.includes('crypto.randomUUID()') && ui.includes('I confirm this action'),
  'admin UI must use action id and confirmation'
)
assert(
  /'pause'[\s\S]*'resume'[\s\S]*'restrict'[\s\S]*'restore'/.test(types),
  'subject action union mismatch'
)
assert(
  audit.includes('Shop paused') &&
    audit.includes('New transactions restricted'),
  'audit presentation omits subject moderation'
)
console.log('PASS Admin Shop/User moderation source and API/UI contracts')

// Preserve the actual hosted direct public read boundary; never grant the private helper to public callers.
const policy = migration.split('create policy listings_public_read')[1].split(';')[0]
assert(policy.includes("listing_channel='resale'"))
assert(!policy.includes('admin_shop_paused'))
const imagePolicy = migration.split('create policy images_public_read')[1].split(';')[0]
assert(!imagePolicy.includes('admin_shop_paused'))
assert(migration.includes("p_action is null or p_action not in"))
assert(migration.includes('Shop is already paused.'))
assert(migration.includes('Seller is already restricted.'))
const fixture = read('tests/fixtures/admin-listing-moderation-assertions.sql')
assert(fixture.includes("seller_id=shop_owner and listing_channel='resale'"))
assert(fixture.includes('set local role anon;'))
console.log('PASS hosted public read boundary and strengthened SQL fixture source contract (not PostgreSQL)')
