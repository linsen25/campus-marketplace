const assert = require('node:assert/strict')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const migration = fs.readFileSync(
  path.resolve(
    'supabase/migrations/20261130023506_uwo_verification_public_wrappers.sql'
  ),
  'utf8'
)
const bin = (name) =>
  path.join(process.env.PG_BIN || 'C:/pgsql/bin', `${name}.exe`)
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith('PG'))
)
function run(name, args, input) {
  const result = spawnSync(bin(name), args, {
    input,
    encoding: 'utf8',
    env,
    windowsHide: true,
    timeout: 30000,
    ...(name === 'pg_ctl' ? { stdio: 'ignore' } : {}),
  })
  assert.equal(result.status, 0, `${name}: ${result.stderr || result.error}`)
  return (result.stdout || '').trim()
}
async function port() {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => resolve(address.port))
    })
  })
}
async function main() {
  const dbPort = await port()
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'uu-uwo-wrapper-'))
  const data = path.join(folder, 'data')
  let started = false
  try {
    run('initdb', ['-D', data, '-U', 'postgres', '--auth=trust', '--no-locale'])
    run('pg_ctl', [
      '-D',
      data,
      '-l',
      path.join(folder, 'postgres.log'),
      '-o',
      `-h 127.0.0.1 -p ${dbPort}`,
      '-w',
      'start',
    ])
    started = true
    const sql = (source) =>
      run(
        'psql',
        [
          '-X',
          '-v',
          'ON_ERROR_STOP=1',
          '-At',
          '-h',
          '127.0.0.1',
          '-p',
          String(dbPort),
          '-U',
          'postgres',
          '-d',
          'postgres',
        ],
        source
      )
    sql(
      `create schema marketplace_private; create role anon; create role authenticated; create role service_role; create function marketplace_private.is_uwo_email_verified(uuid) returns boolean language sql security definer set search_path='' as $$select true$$; create function marketplace_private.begin_uwo_email_verification(uuid,text,text,timestamptz) returns boolean language sql security definer set search_path='' as $$select true$$; create function marketplace_private.complete_uwo_email_verification(uuid,text) returns boolean language sql security definer set search_path='' as $$select true$$; grant usage on schema marketplace_private to service_role; grant execute on all functions in schema marketplace_private to service_role;`
    )
    sql(migration)
    assert.equal(
      sql(
        `set role service_role; select public.marketplace_uwo_verification_status('00000000-0000-4000-8000-000000000001'); reset role;`
      ).split(/\r?\n/)[1],
      't'
    )
    for (const role of ['anon', 'authenticated']) {
      const out = sql(
        `do $$ begin set local role ${role}; begin perform public.marketplace_uwo_verification_status('00000000-0000-4000-8000-000000000001'); raise exception 'accepted'; exception when insufficient_privilege then null; end; end $$;`
      )
      assert.equal(out, 'DO')
    }
    console.log(
      'PASS UWO public wrappers: service role only, private authority preserved.'
    )
  } finally {
    if (started) run('pg_ctl', ['-D', data, '-m', 'immediate', '-w', 'stop'])
    try {
      fs.rmSync(folder, {
        recursive: true,
        force: true,
        maxRetries: 20,
        retryDelay: 250,
      })
    } catch {
      // A Windows pg_ctl handle may be released only after this test exits.
    }
  }
}
main().catch((error) => {
  console.error(error.stack || error.message)
  process.exitCode = 1
})
