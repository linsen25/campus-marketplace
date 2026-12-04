// Starts the unified V1 application only against the canonical UU project.
// Values stay in the ignored .env.uu.local file and are never logged.
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')

const ref = 'uqhyjpjiznpgomuizfqe'
const stripeOrderTest = process.argv.length === 3 && process.argv[2] === '--stripe-order-test'
const stripeTest = stripeOrderTest || (process.argv.length === 3 && process.argv[2] === '--stripe-test')
if (process.argv.length > 2 && !stripeTest) throw new Error('Unknown UU launch mode.')
const file = path.resolve('.env.uu.local')
if (!fs.existsSync(file)) throw new Error('Missing .env.uu.local')
const values = Object.fromEntries(
  fs
    .readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => {
      const index = line.indexOf('=')
      if (index < 1) throw new Error('Invalid .env.uu.local entry')
      return [
        line.slice(0, index),
        line
          .slice(index + 1)
          .trim()
          .replace(/^['"]|['"]$/g, ''),
      ]
    })
)
const anon = values.NEXT_PUBLIC_SUPABASE_ANON_KEY || ''
const secret = values.SUPABASE_SECRET_KEY || ''
if (
  values.APP_ENV !== 'uu' ||
  values.NEXT_PUBLIC_SUPABASE_URL !== `https://${ref}.supabase.co` ||
  !anon ||
  !/^sb_publishable_[A-Za-z0-9_-]+$/.test(anon) ||
  (secret && !/^sb_secret_[A-Za-z0-9_-]+$/.test(secret)) ||
  Object.values(values).some((value) => /(?:sk|pk)_live_/i.test(value))
)
  throw new Error('UU Supabase credentials do not match the canonical project.')

for (const name of [
  'STRIPE_PROVIDER_ENABLED',
  'STRIPE_ORDER_PAYMENTS_ENABLED',
  'STRIPE_ORDER_REFUNDS_ENABLED',
  'STRIPE_ORDER_TRANSFERS_ENABLED',
  'STRIPE_ORDER_TRANSFERS_CREATE_APPROVED',
  'GOOGLE_PLACES_API_KEY',
])
  if (values[name] === 'true') throw new Error(`${name} must remain disabled.`)

if (stripeTest && (
  !/^sk_test_[A-Za-z0-9]+$/.test(values.STRIPE_SECRET_KEY || '') ||
  !/^pk_test_[A-Za-z0-9]+$/.test(values.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || '') ||
  !/^acct_[A-Za-z0-9]+$/.test(values.STRIPE_PLATFORM_ACCOUNT_ID || '') ||
  values.STRIPE_API_VERSION !== '2026-09-30.endive' ||
  values.STRIPE_APPLICATION_ORIGIN !== 'http://localhost:3000' ||
  (values.STRIPE_WORKER_SECRET || '').length < 32 ||
  ['STRIPE_WEBHOOK_SECRET', 'STRIPE_CONNECT_WEBHOOK_SECRET', 'STRIPE_ACCOUNT_WEBHOOK_SECRET']
    .some((name) => !/^whsec_[A-Za-z0-9]+$/.test(values[name] || '')) ||
  !/^sb_secret_[A-Za-z0-9_-]+$/.test(secret) ||
  values.SUPABASE_SERVICE_ROLE_KEY ||
  Object.values(values).some((value) => /(?:sk|pk|rk)_live_/i.test(value))
)) throw new Error('UU Stripe TEST setup is incomplete or unsafe.')

const isolated = { ...process.env }
for (const name of [
  'NEXT_PUBLIC_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_SECRET_KEY',
  'STRIPE_SECRET_KEY',
  'NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY',
  'STRIPE_PLATFORM_ACCOUNT_ID',
  'STRIPE_API_VERSION',
  'STRIPE_APPLICATION_ORIGIN',
  'STRIPE_WEBHOOK_SECRET',
  'STRIPE_CONNECT_WEBHOOK_SECRET',
  'STRIPE_ACCOUNT_WEBHOOK_SECRET',
  'STRIPE_WORKER_SECRET',
  'CRON_SECRET',
  'STRIPE_PROVIDER_ENABLED',
  'STRIPE_ORDER_PAYMENTS_ENABLED',
  'STRIPE_ORDER_REFUNDS_ENABLED',
  'STRIPE_ORDER_TRANSFERS_ENABLED',
  'STRIPE_ORDER_TRANSFERS_CREATE_APPROVED',
  'GOOGLE_PLACES_API_KEY',
])
  isolated[name] = ''

const child = spawn(
  process.execPath,
  ['node_modules/next/dist/bin/next', 'dev', '--webpack', '-p', '3000', ...(stripeTest ? ['-H', '127.0.0.1'] : [])],
  {
    cwd: process.cwd(),
    env: {
      ...isolated,
      ...values,
      APP_ENV: 'uu',
      // Keep the running local development compiler separate from `next build`.
      // A production build may otherwise overwrite `.next` while this server is
      // serving it, which leaves routes with mismatched manifests/chunks.
      NEXT_DIST_DIR: '.next-v1-uu-dev',
      NEXT_PUBLIC_MESSAGES_ENV: 'uu',
      STRIPE_APPLICATION_ORIGIN: 'http://localhost:3000',
      STRIPE_PROVIDER_ENABLED: stripeTest ? 'true' : 'false',
      STRIPE_ORDER_PAYMENTS_ENABLED: stripeOrderTest ? 'true' : 'false',
      // The launcher binds this explicit Sandbox mode to loopback only.
      UU_STRIPE_LOCAL_ORDER_TEST: stripeOrderTest ? 'true' : 'false',
      STRIPE_ORDER_REFUNDS_ENABLED: 'false',
      STRIPE_ORDER_TRANSFERS_ENABLED: 'false',
      STRIPE_ORDER_TRANSFERS_CREATE_APPROVED: 'false',
    },
    stdio: 'inherit',
    windowsHide: true,
  }
)
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)))
