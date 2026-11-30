const assert = require('node:assert/strict')
const fs = require('node:fs')

const card = fs.readFileSync(
  'components/listings/published-listing-card.tsx',
  'utf8'
)
const migration = fs.readFileSync(
  'supabase/migrations/20261129211053_shop_inventory_order_lifecycle.sql',
  'utf8'
)

assert.doesNotMatch(card, /shopReadOnly/)
assert.match(card, /const canInteract = !own/)
assert.match(
  card,
  /useListingOfferContext\(\s*listing\.id,\s*listing\.seller\.id,\s*true\s*\)/s
)
assert.match(card, /messaging\.contact\(\)/)

for (const contract of [
  /shop_inventory_order_reservations/,
  /reserve_shop_inventory_for_order/,
  /settle_shop_inventory_order/,
  /available_quantity >= 1/,
  /on_hand_quantity=on_hand_quantity-1/,
  /reserved_quantity=reserved_quantity-1/,
  /state='sold'/,
  /state='released'/,
  /status=case when i\.available_quantity > 0 then 'available' else 'sold' end/,
  /Seller handoff verification is required for this exchange/,
]) {
  assert.match(migration, contract)
}

console.log(
  'PASS Shop product transaction entry: buyer action gate, server inventory lifecycle, remaining-stock availability, and QR-only external completion contract'
)
