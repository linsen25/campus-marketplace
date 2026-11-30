// Read-only source contract; actual enforcement requires the forward DB migration.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '..')
const migration = fs.readdirSync(path.join(root, 'supabase', 'migrations'))
  .filter((name) => name.endsWith('_resale_edit_integrity.sql'))
assert.equal(migration.length, 1, 'exactly one integrity migration')
const sql = fs.readFileSync(path.join(root, 'supabase', 'migrations', migration[0]), 'utf8')
for (const term of ['listing_channel', 'listing_favorites', 'order_requests',
  "r.status = 'active'", 'holds_listing', 'price_cents > old.price_cents',
  'new.meeting_place_id', 'before update on public.listings']) {
  assert.ok(sql.includes(term), `missing integrity check: ${term}`)
}
const repository = fs.readFileSync(path.join(root, 'lib/server/supabase-listings-repository.ts'), 'utf8')
assert.ok(repository.includes("error.message?.startsWith('Resale editing is ')"))
const form = fs.readFileSync(path.join(root, 'components/listings/listing-form.tsx'), 'utf8')
assert.ok(form.includes('Favorites lock item details'))
console.log('PASS resale edit integrity source contract (database execution not tested)')
