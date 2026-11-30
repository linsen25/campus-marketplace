const assert = require('node:assert/strict')
const fs = require('node:fs')
const net = require('node:net')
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

async function port() {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.listen(0, '127.0.0.1', () => {
      const value = server.address().port
      server.close(() => resolve(value))
    })
  })
}

async function main() {
  const dbPort = await port()
  const folder = fs.mkdtempSync(
    path.join(root, 'tests/artifacts/listing-import-phase1-db-')
  )
  const data = path.join(folder, 'data')
  let started = false
  const psqlArgs = [
    '-X',
    '-v',
    'ON_ERROR_STOP=1',
    '-At',
    '-h',
    '127.0.0.1',
    '-p',
    String(dbPort),
    '-U',
    'import_test',
    '-d',
    'postgres',
  ]
  try {
    run('initdb', [
      '-D',
      data,
      '-U',
      'import_test',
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
      `-h 127.0.0.1 -p ${dbPort}`,
      'start',
    ])
    started = true
    const sql = (text) => run('psql', psqlArgs, text)
    sql(`
      create extension if not exists pgcrypto;
      create schema auth; create schema marketplace_private;
      create role anon noinherit; create role authenticated noinherit; create role service_role noinherit;
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      create table public.profiles(id uuid primary key);
      create table public.shops(id uuid primary key, owner_id uuid not null unique references public.profiles(id));
      create table public.listings(id uuid primary key);
      create function marketplace_private.is_verified_user() returns boolean language sql stable security definer set search_path='' as $$ select auth.uid() is not null $$;
      create function marketplace_private.is_shop_operator(owner uuid) returns boolean language sql stable security definer set search_path='' as $$ select owner=auth.uid() and exists(select 1 from public.shops where owner_id=owner) $$;
      insert into public.profiles values ('10000000-0000-4000-8000-000000000001'),('20000000-0000-4000-8000-000000000002');
      insert into public.shops values ('30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001');
    `)
    sql(
      fs.readFileSync(
        path.join(
          root,
          'supabase/migrations/20261119110000_listing_import_batch_foundation.sql'
        ),
        'utf8'
      )
    )
    const owner =
      "select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false); set role authenticated;"
    const rows =
      '\'[{"line":2,"title":"Delivery product","description":"Valid","priceCents":100,"category":"Books","condition":"good","fulfillment":"DELIVERY","paymentMethod":"interac_etransfer","estimatedDeliveryFeeCents":0}]\'::jsonb'
    const first = sql(
      `${owner} select public.marketplace_create_listing_import_batch('resale','40000000-0000-4000-8000-000000000004',${rows}); reset role;`
    )
    const match = first.match(/[0-9a-f]{8}-[0-9a-f-]{27,}/i)
    assert.ok(match, `expected returned batch id: ${first}`)
    const second = sql(
      `${owner} select public.marketplace_create_listing_import_batch('resale','40000000-0000-4000-8000-000000000004',${rows}); reset role;`
    )
    assert.match(second, new RegExp(match[0]))
    sql(`do $$ begin
      perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false); set role authenticated;
      begin perform public.marketplace_create_listing_import_batch('resale','40000000-0000-4000-8000-000000000004','[{"line":2,"title":"Different","description":"Valid","priceCents":100,"category":"Books","condition":"good","fulfillment":"DELIVERY","paymentMethod":"interac_etransfer","estimatedDeliveryFeeCents":0}]'::jsonb); raise exception 'expected conflict'; exception when sqlstate '23505' then null; end;
      reset role;
    end $$;`)
    sql(`do $$ begin
      perform set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000002',false); set role authenticated;
      begin perform public.marketplace_create_listing_import_batch('shop',gen_random_uuid(),${rows}); raise exception 'expected owner denial'; exception when sqlstate '42501' then null; end;
      reset role;
    end $$;`)
    sql(
      `do $$ begin set role authenticated; begin perform count(*) from marketplace_private.listing_import_batches; raise exception 'expected private denial'; exception when sqlstate '42501' then null; end; reset role; end $$;`
    )
    const count = sql('select count(*) from public.listings;').trim()
    assert.equal(
      count,
      '0',
      'Phase 1 batch registration must not create listings'
    )
    console.log(
      'PASS isolated listing import Phase 1 PostgreSQL: owner-scoped idempotent private batches, Shop ownership denial, private-table denial, and no Listing creation.'
    )
  } finally {
    if (started)
      run('pg_ctl', ['-D', data, '-m', 'immediate', '-w', '-t', '5', 'stop'])
    fs.rmSync(folder, { recursive: true, force: true })
  }
}
main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
