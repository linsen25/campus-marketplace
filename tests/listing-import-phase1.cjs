const assert = require('node:assert/strict')
const fs = require('node:fs')

const migration = fs.readFileSync(
  'supabase/migrations/20261119110000_listing_import_batch_foundation.sql',
  'utf8'
)
const adapter = fs.readFileSync('lib/server/listing-import-batches.ts', 'utf8')
const route = fs.readFileSync('pages/api/listing-imports.ts', 'utf8')

assert.match(
  migration,
  /create table marketplace_private\.listing_import_batches/i
)
assert.match(
  migration,
  /create table marketplace_private\.listing_import_rows/i
)
assert.match(migration, /enable row level security/i)
assert.match(migration, /force row level security/i)
assert.match(
  migration,
  /revoke all on table[\s\S]*anon, authenticated, service_role/i
)
assert.match(migration, /marketplace_create_listing_import_batch/i)
assert.match(migration, /security definer set search_path=''/i)
assert.match(migration, /unique \(owner_id, action_id\)/i)
assert.match(migration, /unique \(batch_id, source_line\)/i)
assert.match(migration, /marketplace_private\.is_shop_operator\(actor\)/i)
assert.match(migration, /p_channel = 'shop'/i)
assert.match(migration, /row_count < 1 or row_count > 100/i)
assert.match(migration, /awaiting_media/i)
assert.doesNotMatch(migration, /imageUrls/)
assert.doesNotMatch(migration, /insert into public\.listings/i)
assert.doesNotMatch(migration, /marketplace_create_shop_listing/i)
assert.doesNotMatch(migration, /marketplace_finalize_listing/i)

assert.match(adapter, /validateListingInput\(/)
assert.match(adapter, /row\.fulfillment !== 'DELIVERY'/)
assert.match(adapter, /photoUrls: \[\]/)
assert.match(adapter, /marketplace_create_listing_import_batch/)
assert.match(route, /requireSameOriginWrite\(req\)/)
assert.match(route, /bodyParser: \{ sizeLimit: '1mb' \}/)

console.log(
  'PASS listing import Phase 1 static contract: private idempotent batches only; no listing creation, image bypass, or meeting bypass.'
)
