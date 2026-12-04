// Starts the application only against the disposable Local Trial Stack.
const { spawn } = require('node:child_process')
const { apiUrl, prepareLocalTrialStack } = require('./local-trial-stack.cjs')

const stack = prepareLocalTrialStack()
const isolated = { ...process.env }
for (const name of [
  'NEXT_PUBLIC_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_SECRET_KEY',
  'STRIPE_SECRET_KEY',
  'NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'STRIPE_PROVIDER_ENABLED',
  'STRIPE_ORDER_PAYMENTS_ENABLED',
  'STRIPE_ORDER_REFUNDS_ENABLED',
  'STRIPE_ORDER_TRANSFERS_ENABLED',
  'STRIPE_ORDER_TRANSFERS_CREATE_APPROVED',
])
  isolated[name] = ''

const child = spawn(
  process.execPath,
  ['node_modules/next/dist/bin/next', 'dev', '--webpack', '-p', '3001'],
  {
    cwd: process.cwd(),
    env: {
      ...isolated,
      APP_ENV: 'local-trial',
      NEXT_PUBLIC_SUPABASE_URL: apiUrl,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: stack.ANON_KEY,
      SUPABASE_SERVICE_ROLE_KEY: stack.SERVICE_ROLE_KEY,
      LOCAL_TRIAL_RESET_ENABLED: 'true',
      NEXT_PUBLIC_LOCAL_TRIAL_RESET_ENABLED: 'true',
      LOCAL_TRIAL_TEST_EMAIL: 'uu-local-trial@example.test',
      NEXT_DIST_DIR: '.next-local-trial-dev',
      STRIPE_PROVIDER_ENABLED: 'false',
      STRIPE_ORDER_PAYMENTS_ENABLED: 'false',
      STRIPE_ORDER_REFUNDS_ENABLED: 'false',
      STRIPE_ORDER_TRANSFERS_ENABLED: 'false',
      STRIPE_ORDER_TRANSFERS_CREATE_APPROVED: 'false',
    },
    stdio: 'inherit',
    windowsHide: true,
  }
)
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)))
