const assert = require('node:assert/strict')
const fs = require('node:fs')

const source = fs.readFileSync(
  'supabase/migrations/20261124100000_shop_membership_verified_trial_reconciliation.sql',
  'utf8'
)

assert.match(source, /Verified Trial prerequisites are not installed/)
assert.match(source, /Unexpected Membership function security boundary/)
assert.match(source, /marketplace_private\.is_verified_user\(\)/)
assert.doesNotMatch(source, /is_western_user\(\)/)
assert.match(source, /pg_advisory_xact_lock\(hashtextextended\('initial_shop_trial:'/)
assert.match(source, /trial_claimed_at is not null/)
assert.match(source, /source='trial' and t\.tier='pro'/)
assert.match(source, /canProvisionInitialShop/)
assert.match(source, /revoke all on function public\.marketplace_shop_membership\(\),public\.marketplace_claim_shop_trial/)
assert.match(source, /grant execute on function public\.marketplace_shop_membership\(\),public\.marketplace_claim_shop_trial\(uuid\)\s+to authenticated/)

console.log('PASS Shop Membership Trial reconciliation static contract')
