const assert = require('node:assert/strict')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const root = path.resolve(__dirname, '..')
const bin = (name) =>
  path.join(
    process.env.PG_BIN || 'C:/pgsql/bin',
    name + (process.platform === 'win32' ? '.exe' : '')
  )
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith('PG'))
)

function run(name, args, input) {
  const result = spawnSync(bin(name), args, {
    input,
    env,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30000,
    maxBuffer: 4 * 1024 * 1024,
  })
  assert.equal(
    result.status,
    0,
    `${name}: ${result.stderr || result.error?.message}`
  )
  return result.stdout
}

async function reservePort() {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.listen(0, '127.0.0.1', () => {
      const value = server.address().port
      server.close(() => resolve(value))
    })
  })
}

async function main() {
  const port = await reservePort()
  const folder = fs.mkdtempSync(
    path.join(os.tmpdir(), 'uu-account-activity-access-')
  )
  const data = path.join(folder, 'data')
  const args = [
    '-X',
    '-v',
    'ON_ERROR_STOP=1',
    '-At',
    '-h',
    '127.0.0.1',
    '-p',
    String(port),
    '-U',
    'activity_test',
    '-d',
    'postgres',
  ]
  let started = false
  try {
    run('initdb', [
      '-D',
      data,
      '-U',
      'activity_test',
      '--auth=trust',
      '--no-locale',
      '--encoding=UTF8',
    ])
    run('pg_ctl', [
      '-D',
      data,
      '-l',
      path.join(folder, 'postgres.log'),
      '-o',
      `-h 127.0.0.1 -p ${port}`,
      'start',
    ])
    started = true
    const sql = (text) => run('psql', args, text)
    sql(`
      create schema auth;
      create schema marketplace_private;
      create role anon noinherit;
      create role authenticated noinherit;
      create role service_role noinherit;
      create table auth.users(id uuid primary key);
      create table public.profiles(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
      $$;
      create function marketplace_private.is_western_user() returns boolean language sql stable as $$select false$$;
      create function marketplace_private.is_verified_user() returns boolean language sql stable as $$select auth.uid() is not null$$;
      create function marketplace_private.public_shop_eligibility(uuid) returns jsonb language sql stable as $$select '{}'::jsonb$$;
      create table public.listings(id uuid primary key,seller_id uuid,status text,published_at timestamptz,listing_channel text default 'resale');
      create table public.orders(id uuid primary key,listing_origin_id uuid,seller_origin_id uuid,lifecycle_status text);
      create table public.transaction_events(order_id uuid,event_type text,created_at timestamptz);
      grant usage on schema public,auth,marketplace_private to anon,authenticated;
    `)
    sql(
      fs.readFileSync(
        path.join(root, 'supabase/migrations/202610160003_account_activity.sql'),
        'utf8'
      )
    )
    sql(`
      do $$ begin
        perform set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
        set role authenticated;
        begin
          perform public.marketplace_account_activity('7D');
          raise exception 'expected legacy Western-only rejection';
        exception when insufficient_privilege then null;
        end;
        reset role;
      end $$;
    `)
    sql(
      fs.readFileSync(
        path.join(
          root,
          'supabase/migrations/20261120202741_account_activity_verified_access.sql'
        ),
        'utf8'
      )
    )
    const output = sql(`
      select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
      set role authenticated;
      select public.marketplace_account_activity('7D');
      reset role;
    `)
    const json = output
      .trim()
      .split(/\r?\n/)
      .find((line) => line.startsWith('{'))
    assert.ok(json, `missing account-activity JSON: ${output}`)
    const result = JSON.parse(json)
    assert.equal(result.period, '7D')
    assert.equal(result.points.length, 7)
    assert(result.points.every((point) => point.overall === 0))
    sql(`
      do $$ begin
        perform set_config('request.jwt.claim.sub','',false);
        set role authenticated;
        begin
          perform public.marketplace_account_activity('7D');
          raise exception 'expected anonymous rejection';
        exception when insufficient_privilege then null;
        end;
        reset role;
      end $$;
    `)
    const grants = sql(`
      select p.prosecdef::text || '|' || coalesce(array_to_string(p.proconfig, ','),'') || '|' ||
        has_function_privilege('anon',p.oid,'EXECUTE')::text || '|' ||
        has_function_privilege('authenticated',p.oid,'EXECUTE')::text || '|' ||
        has_function_privilege('service_role',p.oid,'EXECUTE')::text
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.proname='marketplace_account_activity'
        and pg_get_function_identity_arguments(p.oid)='p_period text';
    `).trim()
    assert.equal(grants, 'true|search_path=""|false|true|false')
    console.log(
      'PASS Account Activity verified-access migration: verified non-Western owner scope, anonymous denial, hardened definer and execute grants'
    )
  } finally {
    if (started) run('pg_ctl', ['-D', data, '-m', 'immediate', 'stop'])
    const resolved = path.resolve(folder)
    assert(resolved.startsWith(path.resolve(os.tmpdir())))
    fs.rmSync(resolved, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
