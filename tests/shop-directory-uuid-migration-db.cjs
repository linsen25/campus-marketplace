const assert = require('node:assert/strict')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const root = path.resolve(__dirname, '..')
const migration = fs.readFileSync(
  path.join(
    root,
    'supabase/migrations/20261130014807_fix_public_shop_listing_uuid.sql'
  ),
  'utf8'
)
const old = migration.match(
  /expected_old text := \$uu_body\$\n([\s\S]*?)\n\$uu_body\$;/
)
assert.ok(old, 'could not extract the migration precondition function body')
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
async function freePort() {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => resolve(address.port))
    })
  })
}

async function main() {
  const port = await freePort()
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'uu-shop-uuid-'))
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
      `-h 127.0.0.1 -p ${port}`,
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
          String(port),
          '-U',
          'postgres',
          '-d',
          'postgres',
        ],
        source
      )
    sql(`
      create schema marketplace_private;
      create role anon noinherit;
      create role authenticated noinherit;
      create role service_role noinherit;
      create function marketplace_private.public_shop_query(p_query jsonb, p_keys text[])
      returns jsonb language plpgsql immutable set search_path='' as $fn$
${old[1]}
$fn$;
      revoke all on function marketplace_private.public_shop_query(jsonb,text[]) from public, anon, authenticated, service_role;
    `)
    sql(migration)
    const value = (query) => sql(query).split(/\r?\n/).at(-1)
    assert.equal(
      value(
        `select marketplace_private.public_shop_query('{"id":"00000000-0000-4000-8000-000000000001"}',array['id'])->>'id';`
      ),
      '00000000-0000-4000-8000-000000000001'
    )
    for (const query of [
      `'{"id":"00000000-0000-4000-000000000001"}'`,
      `'{"id":"not-a-uuid"}'`,
      `'{"unexpected":true}'`,
      `'{"page":0}'`,
      `'{"pageSize":101}'`,
      `'{"sort":"unsupported"}'`,
    ]) {
      const output = sql(
        `do $$ begin begin perform marketplace_private.public_shop_query(${query}::jsonb,array['id','page','pageSize','sort']); raise exception 'accepted'; exception when check_violation then null; end; end $$;`
      )
      assert.equal(output, 'DO')
    }
    assert.equal(
      value(
        `select marketplace_private.public_shop_query('{"sort":"highest-rated"}',array['sort'])->>'sort';`
      ),
      'highest-rated'
    )
    assert.equal(
      value(
        `select marketplace_private.public_shop_query('{"sort":"best-selling"}',array['sort'])->>'sort';`
      ),
      'best-selling'
    )
    const meta = value(
      `select prosecdef::text || ':' || provolatile::text || ':' || coalesce(array_to_string(proconfig,','),'') || ':' || has_function_privilege('anon','marketplace_private.public_shop_query(jsonb,text[])','execute')::text from pg_proc where oid='marketplace_private.public_shop_query(jsonb,text[])'::regprocedure;`
    )
    assert.equal(meta, 'false:i:search_path="":false')
    console.log(
      'PASS Shop UUID validator migration: valid UUID, invalid inputs, paging, sort allowlist, and private ACL invariants.'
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
      // Windows can release pg_ctl's log only after this process exits.
    }
  }
}
main().catch((error) => {
  console.error(error.stack || error.message)
  process.exitCode = 1
})
