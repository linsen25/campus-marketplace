const assert = require('node:assert/strict')
const fs = require('node:fs')

const migration = fs.readFileSync(
  'supabase/migrations/20261122000000_notification_sounds_default_on.sql',
  'utf8'
)

assert.match(
  migration,
  /alter column notification_sounds set default true/i,
  'the database default must enable sounds for new rows'
)
assert.match(
  migration,
  /\{"inApp":true,"sounds":true,"email":true\}/,
  'the no-row GET projection must enable sounds'
)
assert.match(
  migration,
  /case when p_key = 'sounds' then p_value else true end/,
  'first writes for email/in-app must initialize sounds on'
)
assert.match(
  migration,
  /else notification_preferences\.notification_sounds/,
  'later non-sound writes must preserve an explicit sound choice'
)
assert.match(
  migration,
  /security definer\s+set search_path = ''/i
)
assert.match(migration, /marketplace_private\.is_verified_user\(\)/)
assert.match(
  migration,
  /revoke all on function public\.marketplace_notification_preferences\(\),/i
)
assert.doesNotMatch(
  migration,
  /update\s+public\.notification_preferences\s+set/i,
  'existing user choices must not be backfilled'
)

console.log(
  'PASS notification sound defaults static contract: default-on creation, verified-only RPCs, preserved opt-outs, and no historical backfill'
)
