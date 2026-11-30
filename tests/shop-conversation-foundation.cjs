const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')
const migration = read(
  'supabase/migrations/20261126044852_shop_conversation_subjects.sql'
)
const types = read('types/conversation.ts')
const api = read('lib/messages-api.ts')
const route = read('pages/api/messages/conversations/[[...segments]].ts')
const repository = read('lib/server/supabase-messages-repository.ts')
const chat = read('components/home/messages-chat.tsx')
const shop = read('components/shops/shop-page.tsx')

assert.match(migration, /subject_kind.*'listing'.*'shop'/s)
assert.match(migration, /conversations_subject_shape_check/)
assert.match(migration, /shop_id uuid references public\.shops/i)
assert.match(migration, /conversations_shop_identity/)
assert.match(
  migration,
  /create or replace function public\.marketplace_find_or_create_shop_conversation\(p_shop_id uuid\)/
)
assert.match(migration, /marketplace_private\.is_verified_user\(\)/)
assert.match(migration, /source\.owner_id = actor/)
assert.match(migration, /public_shop_eligibility\(source\.owner_id\) is null/)
assert.match(migration, /pg_advisory_xact_lock/)
assert.match(
  migration,
  /revoke all on function public\.marketplace_find_or_create_shop_conversation\(uuid\)/
)
assert.match(
  migration,
  /grant execute on function public\.marketplace_find_or_create_shop_conversation\(uuid\)\s*\n?\s*to authenticated/
)
assert.doesNotMatch(migration, /marketplace_contact_seller\(/)

assert.match(types, /subject: \{ kind: 'listing'; listing: ChatListing \}/)
assert.match(types, /subject: \{ kind: 'shop'; shop: ChatShop \}/)
assert.match(api, /findShopConversation/)
assert.match(route, /req\.body\.intent === 'contact-shop'/)
assert.match(route, /repository\.findOrCreateShop\(req\.body\.shopId\)/)
assert.match(repository, /marketplace_find_or_create_shop_conversation/)
assert.match(repository, /subject: \{ kind: 'shop', shop \}/)
assert.match(chat, /Shop-only conversation intentionally has no Listing, Offer, or Order path/)
assert.match(
  chat,
  /const formal =\s*Boolean\(listing\) && !orderVisuals\.enabled && isConfiguredUuProject\(\)/
)
assert.match(shop, /useContactShop/)
assert.match(shop, /loading=\{contact\.busy\}/)
assert.match(shop, /onClick=\{contact\.contact\}/)

console.log('PASS shop conversation foundation static contract')
