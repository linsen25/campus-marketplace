const assert = require('node:assert/strict')
const fs = require('node:fs')

const repository = fs.readFileSync(
  'lib/server/shop-profile-repository.ts',
  'utf8'
)
const migration = fs.readFileSync(
  'supabase/migrations/20261204111500_shop_profile_content_safety_authority.sql',
  'utf8'
)

assert.match(repository, /preparePublicTextSafety/)
assert.match(repository, /surface: 'shop_text'/)
assert.match(repository, /\$\{ownerId\.toLowerCase\(\)\}:shop-profile/)
assert.match(
  repository,
  /await prepareShopProfileSafety\(client, user\.id, fields\)/
)
assert.match(repository, /patch\.name \?\? current\.name/)
assert.match(repository, /patch\.description \?\? current\.description/)
assert.match(
  migration,
  /create function marketplace_private\.guard_shop_profile_content_safety\(\)/
)
assert.match(
  migration,
  /before insert or update of name, description, about on public\.shops/
)
assert.match(migration, /require_content_safety_text\(/)
assert.match(migration, /new\.owner_id::text \|\| ':shop-profile'/)
assert.match(
  migration,
  /revoke all on function marketplace_private\.guard_shop_profile_content_safety\(\)/
)
assert.doesNotMatch(migration, /grant execute/i)

console.log(
  'PASS shop profile content-safety repository receipt binding and direct-write trigger contract'
)
