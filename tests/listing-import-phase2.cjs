const assert = require('node:assert/strict')
const fs = require('node:fs')

const migration = fs.readFileSync(
  'supabase/migrations/20261119150000_listing_import_row_execution.sql',
  'utf8'
)
const imageMigration = fs.readFileSync(
  'supabase/migrations/20261120100000_listing_import_image_urls.sql',
  'utf8'
)
const executor = fs.readFileSync('lib/server/listing-import-batches.ts', 'utf8')
const route = fs.readFileSync(
  'pages/api/listing-imports/[batchId]/rows/[line].ts',
  'utf8'
)
const dialog = fs.readFileSync(
  'components/listings/product-import-dialog.tsx',
  'utf8'
)

assert.match(migration, /import_action_id uuid/i)
assert.match(migration, /listing_import_rows_creation_action_unique/i)
assert.match(migration, /marketplace_claim_listing_import_row/i)
assert.match(migration, /marketplace_record_listing_import_row/i)
assert.match(migration, /marketplace_complete_listing_import_row/i)
assert.match(migration, /security definer set search_path=''/i)
assert.match(migration, /revoke all on function[\s\S]*service_role/i)
assert.match(migration, /published_at is not null/i)
assert.match(migration, /l\.import_action_id=r\.creation_action_id/i)
assert.match(migration, /l\.id=r\.creation_action_id/i)
assert.match(migration, /l\.listing_channel='resale'/i)
assert.match(migration, /l\.listing_channel='shop'/i)
assert.match(
  imageMigration,
  /create or replace function public\.marketplace_create_listing_import_batch/i
)
assert.match(
  imageMigration,
  /jsonb_array_length\(row_input->'imageUrls'\) not between 1 and 6/i
)
assert.match(imageMigration, /security definer set search_path=''/i)
assert.match(imageMigration, /revoke all on function/i)
assert.match(executor, /createShopListing\(input, claimed\.actionId\)/)
assert.match(executor, /createListing\(input, claimed\.actionId\)/)
assert.match(executor, /expectedImageCount/)
assert.match(executor, /marketplace_record_listing_import_row/)
assert.match(route, /requireSameOriginWrite\(req\)/)
assert.match(route, /executeListingImportRow/)
assert.doesNotMatch(dialog, /uploadListingImage/)
assert.doesNotMatch(dialog, /getCreationListing/)
assert.doesNotMatch(dialog, /Add images & confirm/)
assert.match(dialog, /Import results/)
assert.match(dialog, /Retry failed/)
assert.doesNotMatch(dialog, /image_url/)
assert.match(executor, /importRemoteListingImages/)
assert.match(executor, /repository\.finalizeListing/)

console.log(
  'PASS listing import Phase 2 static contract: idempotent draft creation, protected local media, finalize, completion, and retry.'
)
