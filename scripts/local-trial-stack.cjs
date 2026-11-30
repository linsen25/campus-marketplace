/*
 * Local Trial browser harness.  It owns a disposable Supabase Stack that is
 * deliberately separate from both the linked cloud project and the existing
 * `pwa` local Stack.  It never passes --linked to the Supabase CLI.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const projectId = 'uu_v1_local_trial'
const apiUrl = 'http://127.0.0.1:55321'
const runtimeRoot = path.join(os.tmpdir(), 'uu-v1-local-trial')
const sourceRoot = path.resolve(__dirname, '..')
const sourceSupabase = path.join(sourceRoot, 'supabase')

function assertRuntimeRoot() {
  const expected = path.resolve(os.tmpdir(), 'uu-v1-local-trial')
  if (path.resolve(runtimeRoot) !== expected)
    throw new Error('Refusing an unexpected Local Trial runtime directory.')
}

function cli(args, options = {}) {
  if (args.includes('--linked')) throw new Error('Local Trial Stack never uses --linked.')
  const command = process.platform === 'win32' ? 'npx.cmd' : 'npx'
  const result = spawnSync(command, ['supabase', '--workdir', runtimeRoot, ...args], {
    cwd: sourceRoot,
    encoding: 'utf8',
    stdio: options.capture ? 'pipe' : 'inherit',
    windowsHide: true,
    // npm's Windows shim is a .cmd file; Node cannot spawn it directly.
    shell: process.platform === 'win32',
    env: { ...process.env, SUPABASE_DISABLE_TELEMETRY: '1' },
  })
  if (result.status !== 0) {
    if (options.capture) process.stderr.write(result.stderr || result.stdout || '')
    throw new Error(`Local Trial Supabase command failed: ${args.join(' ')}`)
  }
  return result.stdout || ''
}

function isolatedConfig() {
  const original = fs.readFileSync(path.join(sourceSupabase, 'config.toml'), 'utf8')
  return original
    .replace(/^project_id\s*=\s*".*"$/m, `project_id = "${projectId}"`)
    .replace(/^port\s*=\s*54321$/m, 'port = 55321')
    .replace(/^port\s*=\s*54322$/m, 'port = 55322')
    .replace(/^shadow_port\s*=\s*54320$/m, 'shadow_port = 55320')
    .replace(/^port\s*=\s*54323$/m, 'port = 55323')
    .replace(/^port\s*=\s*54324$/m, 'port = 55324')
    .replace(/^port\s*=\s*54329$/m, 'port = 55329')
    .replace(/^port\s*=\s*54327$/m, 'port = 55327')
    .replace(/site_url\s*=\s*"http:\/\/127\.0\.0\.1:3000"/, 'site_url = "http://127.0.0.1:3001"')
    .replace(/additional_redirect_urls\s*=\s*\[[^\]]*\]/, 'additional_redirect_urls = ["http://127.0.0.1:3001"]')
    .replace(/(\[db\.seed\][\s\S]*?enabled\s*=\s*)true/, '$1false')
    // The registered workers intentionally target the UU cloud project. They
    // are excluded from this browser-only local harness rather than copied.
    .replace(/\n\[functions\.[\s\S]*$/, '\n')
}

function copyRuntimeFiles() {
  assertRuntimeRoot()
  const supabase = path.join(runtimeRoot, 'supabase')
  fs.mkdirSync(supabase, { recursive: true })
  // A previous harness run may have copied cloud-only workers.  This exact
  // temp directory is owned by the harness; never touch any repository path.
  const functions = path.join(supabase, 'functions')
  if (fs.existsSync(functions)) fs.rmSync(functions, { recursive: true, force: true })
  fs.writeFileSync(path.join(supabase, 'config.toml'), isolatedConfig())
  const migrations = path.join(supabase, 'migrations')
  if (fs.existsSync(migrations)) fs.rmSync(migrations, { recursive: true, force: true })
  fs.mkdirSync(migrations, { recursive: true })
  // The repository includes remote-reconciliation bridges that correctly
  // fail closed against a blank database.  The browser Trial harness needs
  // only the historical baseline, Billing provider domain, and its four
  // Trial/Provision migrations; keeping the bridge files out preserves their
  // production preconditions rather than weakening them for local use.
  const required = new Set([
    '20261117160034_shop_billing_security_foundation.sql',
    '20261117161641_shop_billing_checkout_command.sql',
    '20261117164538_shop_billing_webhook_foundation.sql',
    '20261117175102_shop_billing_membership_provider_terms.sql',
    '20261117212126_shop_billing_invoice_reconciliation.sql',
    '20261118024311_shop_billing_invoice_proof_entitlements.sql',
    '20261118083423_shop_billing_reversal_reconciliation.sql',
    '20261118091746_shop_billing_reversal_entitlements.sql',
    '20261119001659_shop_billing_reversal_manual_review.sql',
    '20261119053840_shop_billing_reversal_governance_records.sql',
    '20261119120000_shop_billing_checkout_terms.sql',
    '20261119143000_shop_billing_one_month_payment_terms.sql',
    '20261119144500_shop_billing_one_month_webhook_binding.sql',
    '20261122013000_shop_initial_paid_provisioning.sql',
    '20261122013200_shop_logo_storage.sql',
    '20261123120000_shop_initial_trial_provisioning.sql',
    '20261124100000_shop_membership_verified_trial_reconciliation.sql',
  ])
  for (const file of fs.readdirSync(path.join(sourceSupabase, 'migrations')).sort()) {
    const version = file.slice(0, 14)
    if (version <= '20261113044824' || required.has(file))
      fs.copyFileSync(path.join(sourceSupabase, 'migrations', file), path.join(migrations, file))
  }
  fs.copyFileSync(
    path.join(sourceRoot, 'scripts', 'local-trial-reset.sql'),
    path.join(supabase, 'local-trial-reset.sql')
  )
}

function status() {
  const raw = cli(['status', '-o', 'json'], { capture: true })
  const match = raw.match(/\{[\s\S]*\}\s*$/)
  if (!match) throw new Error('Local Trial Stack status did not return JSON.')
  const value = JSON.parse(match[0])
  if (value.API_URL !== apiUrl || !value.ANON_KEY || !value.SERVICE_ROLE_KEY)
    throw new Error('Local Trial Stack did not start on its isolated loopback URL.')
  return value
}

function installFixture() {
  const psql =
    process.env.PSQL_PATH ||
    (process.platform === 'win32' ? 'C:\\pgsql\\bin\\psql.exe' : 'psql')
  const file = path.join(runtimeRoot, 'supabase', 'local-trial-reset.sql')
  const result = spawnSync(
    psql,
    [
      '-v',
      'ON_ERROR_STOP=1',
      '-h',
      '127.0.0.1',
      '-p',
      '55322',
      '-U',
      'postgres',
      '-d',
      'postgres',
      '-f',
      file,
    ],
    {
      encoding: 'utf8',
      stdio: 'inherit',
      windowsHide: true,
      env: { ...process.env, PGPASSWORD: 'postgres', PGSSLMODE: 'disable' },
    }
  )
  if (result.status !== 0)
    throw new Error('Unable to install the Local Trial reset fixture.')
}

function prepareLocalTrialStack() {
  copyRuntimeFiles()
  let running = null
  try {
    running = status()
  } catch {
    // Edge functions in this repository are intentionally cloud-bound and
    // irrelevant to the local Trial browser contract.
    cli(['start', '--exclude', 'edge-runtime'])
    running = status()
  }
  const marker = path.join(runtimeRoot, '.trial-fixture-ready')
  if (!fs.existsSync(marker)) {
    // `--local` is intentional: the generated runtime has no project link.
    cli(['db', 'reset', '--local', '--no-seed'])
    // CLI db query prepares one statement at a time, while this fixture has a
    // function definition plus explicit grants. Use psql only against the
    // dedicated loopback port; it is never given a remote URL.
    installFixture()
    fs.writeFileSync(marker, 'fixture installed\n')
  }
  return status() || running
}

module.exports = { apiUrl, prepareLocalTrialStack, runtimeRoot }
