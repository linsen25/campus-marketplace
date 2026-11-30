const assert = require('node:assert/strict')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const root = path.resolve(__dirname, '..')
const bin = (name) =>
  path.join(process.env.PG_BIN || 'C:/pgsql/bin', name + (process.platform === 'win32' ? '.exe' : ''))
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith('PG'))
)
const run = (name, args, input) => {
  const result = spawnSync(bin(name), args, {
    input,
    env,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30000,
  })
  assert.equal(
    result.status,
    0,
    `${name}: ${result.stderr || result.error?.message}`
  )
  return result.stdout
}
const port = () =>
  new Promise((resolve) => {
    const server = net.createServer()
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => resolve(address.port))
    })
  })

async function main() {
  const dbPort = await port()
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'uu-rating-r3-db-'))
  const data = path.join(folder, 'data')
  let started = false
  const args = [
    '-X',
    '-v',
    'ON_ERROR_STOP=1',
    '-At',
    '-h',
    '127.0.0.1',
    '-p',
    String(dbPort),
    '-U',
    'review_r3',
    '-d',
    'postgres',
  ]
  try {
    run('initdb', [
      '-D',
      data,
      '-U',
      'review_r3',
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
    const sql = (source) => run('psql', args, source)
    const buyer = '10000000-0000-4000-8000-000000000001'
    const seller = '20000000-0000-4000-8000-000000000002'
    const other = '30000000-0000-4000-8000-000000000003'
    const shop = '40000000-0000-4000-8000-000000000004'
    const resale = '50000000-0000-4000-8000-000000000005'
    const product = '60000000-0000-4000-8000-000000000006'
    const resaleOrder = '70000000-0000-4000-8000-000000000007'
    const shopOrder = '70000000-0000-4000-8000-000000000008'
    sql(`create extension if not exists pgcrypto; create schema auth; create schema marketplace_private;
      create role anon noinherit; create role authenticated noinherit; create role service_role noinherit;
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      create table public.profiles(id uuid primary key,display_name text); create table public.shops(id uuid primary key,owner_id uuid unique references public.profiles(id));
      create table public.listings(id uuid primary key,seller_id uuid references public.profiles(id),listing_channel text); create table public.orders(id uuid primary key,buyer_id uuid references public.profiles(id),seller_id uuid references public.profiles(id),listing_id uuid references public.listings(id),lifecycle_status text,payment_status text);
      create table public.transaction_events(id uuid primary key default gen_random_uuid(),order_id uuid,event_type text,created_at timestamptz); create table marketplace_private.external_exchanges(order_id uuid primary key,disputed_at timestamptz); create table marketplace_private.protection_cases(order_id uuid primary key,state text);
      create function marketplace_private.is_verified_user() returns boolean language sql stable security definer set search_path='' as $$select auth.uid() is not null$$;
      insert into public.profiles values('${buyer}','Buyer'),('${seller}','Seller'),('${other}','Other'); insert into public.shops values('${shop}','${seller}'); insert into public.listings values('${resale}','${seller}','resale'),('${product}','${seller}','shop'); insert into public.orders values('${resaleOrder}','${buyer}','${seller}','${resale}','completed','paid'),('${shopOrder}','${buyer}','${seller}','${product}','completed','paid'); insert into public.transaction_events(order_id,event_type,created_at) values('${resaleOrder}','order_completed',clock_timestamp()),('${shopOrder}','order_completed',clock_timestamp());`)
    for (const file of [
      '20261126100728_rating_review_authority_foundation.sql',
      '20261126204612_rating_review_public_read_and_replies.sql',
    ])
      sql(fs.readFileSync(path.join(root, 'supabase/migrations', file), 'utf8'))
    const asBuyer = `select set_config('request.jwt.claim.sub','${buyer}',false); set role authenticated;`
    const migration = fs.readdirSync(path.join(root,'supabase/migrations')).filter(x => /^\d+_review_pair_authority\.sql$/.test(x))
    assert.equal(migration.length,1)
    for (const file of ['20261127010426_rating_review_comment_200_limit.sql',migration[0]])
      sql(fs.readFileSync(path.join(root,'supabase/migrations',file),'utf8'))
    const payload = (subjectType, suffix, ratingUnits=8) => JSON.stringify({subjectType,ratingUnits,comment:'Good',quickTags:[],actionId:`80000000-0000-4000-8000-00000000000${suffix}`})
    const pair = (order, a,b) => `public.marketplace_submit_order_review_pair('${order}','${a}'::jsonb,'${b}'::jsonb)`
    const a=payload('resale_seller',1), b=payload('resale_product',2)
    const call=pair(resaleOrder,a,b)
    const bad=pair(resaleOrder,a,payload('resale_product',2,11))
    sql(`do $$ begin perform set_config('request.jwt.claim.sub','${buyer}',false); set role authenticated; begin perform ${bad}; raise exception 'expected invalid rating denial'; exception when sqlstate '23514' then null; end; reset role; end $$;`)
    assert.equal(sql('select count(*) from marketplace_private.reviews;').trim(),'0')
    assert.equal(sql('select count(*) from marketplace_private.review_commands;').trim(),'0')
    assert.match(sql(`${asBuyer} select ${call}; reset role;`),/resale_product/)
    assert.match(sql(`${asBuyer} select ${call}; reset role;`),/"idempotent": true/)
    assert.equal(sql('select count(*) from marketplace_private.reviews;').trim(),'2')
    const shopCall=pair(shopOrder,payload('shop',3),payload('shop_product',4))
    sql(`${asBuyer} select ${shopCall}; reset role;`)
    assert.equal(sql('select count(*) from marketplace_private.reviews;').trim(),'4')
    assert.match(sql(`select public.marketplace_get_review_summary('resale_product','${resale}');`),/"reviewCount": 1/)
    assert.match(sql(`select public.marketplace_get_public_reviews('resale_product','${resale}',10);`),/Buyer/)
    assert.match(sql(`${asBuyer} select public.marketplace_get_order_reviews('${resaleOrder}'); reset role;`),/resale_product/)
    sql(`do $$ begin perform set_config('request.jwt.claim.sub','${other}',false); set role authenticated; begin perform ${call}; raise exception 'expected participant denial'; exception when sqlstate '23514' then null; end; reset role; end $$;`)
    assert.equal(sql("select has_function_privilege('anon','public.marketplace_submit_order_review_pair(uuid,jsonb,jsonb)','execute');").trim(),'f')
    assert.equal(sql("select has_function_privilege('service_role','public.marketplace_submit_order_review_pair(uuid,jsonb,jsonb)','execute');").trim(),'f')
    console.log('PASS review pair isolated PostgreSQL fixture: rollback, replay, both channels, public projection, and access')
  } finally {
    if (started) run('pg_ctl', ['-D', data, 'stop', '-m', 'fast'])
    fs.rmSync(folder, { recursive: true, force: true })
  }
}
main().catch((error) => {
  console.error(error.stack || error.message)
  process.exitCode = 1
})
