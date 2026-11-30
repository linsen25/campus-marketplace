const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const migration = fs.readFileSync(
  path.join(
    __dirname,
    '..',
    'supabase/migrations/20261119143000_shop_billing_one_month_payment_terms.sql'
  ),
  'utf8'
)

assert.match(migration, /shop_billing_payment_proofs/)
assert.match(migration, /shop_membership_one_month_provider_terms/)
assert.match(migration, /shop_billing_payment_entitlement_applications/)
assert.match(migration, /shop_billing_payment_reversal_links/)
assert.match(migration, /marketplace_shop_billing_reconcile_one_month_payment/)
assert.match(migration, /marketplace_shop_billing_apply_one_month_payment_proof/)
assert.match(migration, /auth\.role\(\) is distinct from 'service_role'/)
assert.match(migration, /revoke all on marketplace_private\.shop_billing_payment_proofs/)
assert.match(migration, /unique\(provider,provider_account_id,provider_payment_intent_id\)/)
assert.match(migration, /unique\(payment_proof_id,provider_reversal_id\)/)
assert.match(migration, /billing_term<>'one_month'/)
assert.match(migration, /checkout_mode<>'payment'/)
assert.doesNotMatch(migration, /provider_subscription_id text not null/)
assert.doesNotMatch(migration, /provider_invoice_id text not null/)

console.log(
  'PASS One-month Billing term static contract: isolated payment proof, proof-bound term/application, reversal linkage, and service-only access.'
)
