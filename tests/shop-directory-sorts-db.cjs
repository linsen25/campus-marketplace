// Disposable native PostgreSQL regression for public directory ordering.
// It never reads PG_* credentials or connects to Supabase.
const fs = require('node:fs')
const net = require('node:net')
const path = require('node:path')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')

const root = path.resolve(__dirname, '..')
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith('PG'))
)
const bin = (name) =>
  path.join(
    process.env.PG_BIN || 'C:/pgsql/bin',
    `${name}${process.platform === 'win32' ? '.exe' : ''}`
  )
function run(name, args, input) {
  const result = spawnSync(bin(name), args, {
    input,
    env,
    windowsHide: true,
    encoding: 'utf8',
    timeout: 30000,
    ...(name === 'pg_ctl' ? { stdio: 'ignore' } : {}),
  })
  assert.equal(result.status, 0, `${name}: ${result.stderr || result.error}`)
  return (result.stdout || '').trim()
}

function removeDisposableDirectory(folder) {
  let lastError
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      fs.rmSync(folder, { recursive: true, force: true })
      return
    } catch (error) {
      lastError = error
      // PostgreSQL can retain a Windows file handle briefly after pg_ctl
      // confirms shutdown. This is only a disposable test directory.
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250)
    }
  }
  throw lastError
}

async function main() {
  const port = await new Promise((resolve) => {
    const server = net.createServer()
    server.listen(0, '127.0.0.1', () => {
      const value = server.address().port
      server.close(() => resolve(value))
    })
  })
  // Keep disposable PostgreSQL state outside the repository: Windows can hold
  // the workspace artifacts directory open while the editor or test runner is
  // active. This regression does not need its artifacts persisted.
  const folder = fs.mkdtempSync(
    path.join(require('node:os').tmpdir(), 'uu-shop-directory-sorts-')
  )
  const data = path.join(folder, 'data')
  let started = false
  try {
    run('initdb', [
      '-D',
      data,
      '-U',
      'sort_test',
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
      '-w',
      'start',
    ])
    started = true
    const sql = (text) =>
      run(
        'psql',
        [
          '-X',
          '-v',
          'ON_ERROR_STOP=1',
          '-h',
          '127.0.0.1',
          '-p',
          String(port),
          '-U',
          'sort_test',
          '-d',
          'postgres',
          '-At',
        ],
        text
      )
    sql(`
      create schema marketplace_private;
      create role anon noinherit;
      create role authenticated noinherit;
      create role service_role noinherit;
      create table public.profiles(id uuid primary key, username text);
      create table public.shops(id uuid primary key, owner_id uuid not null unique, name text not null, category text not null, description text not null, created_at timestamptz not null);
      create table marketplace_private.reviews(id uuid primary key, subject_type text not null, shop_id uuid, rating_units integer not null, moderation_status text not null);
      create table public.completed_fact_rows(owner_id uuid, listing_channel text, sale_eligible boolean);
      create function marketplace_private.public_shop_eligibility(uuid) returns jsonb language sql stable set search_path='' as $$ select jsonb_build_object('refreshAfterMs',1000,'badgeTier','pro') $$;
      create function marketplace_private.public_shop_profile(p_shop public.shops) returns jsonb language sql stable set search_path='' as $$
        select jsonb_build_object('id',p_shop.id,'sellerProfileId',p_shop.owner_id,'username',p.username,'shopName',p_shop.name,'category',p_shop.category,'description',p_shop.description,'badgeTier','pro') from public.profiles p where p.id=p_shop.owner_id
      $$;
      create function marketplace_private.completed_order_facts(p_owner uuid,p_from timestamptz,p_until timestamptz) returns table(order_id uuid,listing_origin_id uuid,seller_origin_id uuid,listing_channel text,shop_origin_id uuid,completed_at timestamptz,payment_mode text,payment_status text,currency text,unit_cost_cents bigint,sale_eligible boolean) language plpgsql stable set search_path='' as $$
      begin
        if p_until - p_from > interval '366 days' then raise exception 'Invalid fact range.' using errcode='23514'; end if;
        return query select null::uuid,null::uuid,p_owner,f.listing_channel,null::uuid,clock_timestamp(),'external','paid','CAD',null::bigint,f.sale_eligible from public.completed_fact_rows f where f.owner_id=p_owner;
      end
      $$;
      insert into public.profiles values
        ('10000000-0000-4000-8000-000000000001','new_shop'),
        ('20000000-0000-4000-8000-000000000002','rated_shop'),
        ('30000000-0000-4000-8000-000000000003','selling_shop');
      insert into public.shops values
        ('11000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','New Shop','Electronics','new','2026-11-29T12:00:00Z'),
        ('22000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000002','Rated Shop','Electronics','rated','2026-11-28T12:00:00Z'),
        ('33000000-0000-4000-8000-000000000003','30000000-0000-4000-8000-000000000003','Selling Shop','Electronics','selling','2026-11-27T12:00:00Z');
      insert into marketplace_private.reviews values
        ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','shop','22000000-0000-4000-8000-000000000002',10,'visible'),
        ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','shop','22000000-0000-4000-8000-000000000002',8,'visible'),
        ('cccccccc-cccc-4ccc-8ccc-cccccccccccc','shop','33000000-0000-4000-8000-000000000003',6,'hidden');
      insert into public.completed_fact_rows values
        ('30000000-0000-4000-8000-000000000003','shop',true),
        ('30000000-0000-4000-8000-000000000003','shop',true),
        ('30000000-0000-4000-8000-000000000003','shop',true),
        ('20000000-0000-4000-8000-000000000002','resale',true);
    `)
    for (const migration of [
      '20261129213437_shop_directory_verified_sorts.sql',
      '20261130013449_shop_directory_sort_range_fix.sql',
    ])
      sql(
        fs.readFileSync(
          path.join(root, 'supabase/migrations', migration),
          'utf8'
        )
      )
    const call = (sort, page = 1) => {
      const raw = sql(
        `set role anon; select public.marketplace_public_shops(jsonb_build_object('sort','${sort}','pageSize',1,'page',${page})); reset role;`
      )
      return JSON.parse(raw.split(/\r?\n/).find((line) => line.startsWith('{')))
    }
    assert.equal(call('newest').shops[0].shopName, 'New Shop')
    assert.equal(call('highest-rated').shops[0].shopName, 'Rated Shop')
    assert.equal(call('best-selling').shops[0].shopName, 'Selling Shop')
    assert.equal(call('highest-rated', 2).shops[0].shopName, 'New Shop')
    assert.equal(
      JSON.stringify(call('highest-rated')).includes('average_rating_units'),
      false,
      'public payload must not expose internal ranking facts'
    )
    const rejection = sql(`
      do $$ begin
        begin perform public.marketplace_public_shops('{"sort":"recommended"}'::jsonb); raise exception 'expected reject';
        exception when sqlstate '23514' then null; end;
      end $$;
    `)
    assert.equal(rejection, 'DO')
    console.log(
      'PASS isolated Shop directory sorts: newest, visible Shop ratings, eligible completed sales, stable paging, whitelist, and no private ranking payload'
    )
  } finally {
    if (started)
      run('pg_ctl', ['-D', data, '-m', 'immediate', '-w', '-t', '5', 'stop'])
    try {
      removeDisposableDirectory(folder)
    } catch (error) {
      // The test process can retain a Windows handle to pg_ctl's log until
      // process exit. Do not turn a successful SQL contract into a false
      // failure; the directory is still uniquely prefixed and disposable.
      console.warn(
        `WARN deferred disposable cleanup: ${folder} (${error.code})`
      )
    }
  }
}
main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
