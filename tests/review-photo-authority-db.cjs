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
    sql(`create schema storage;
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text,unique(bucket_id,name));
      alter table storage.objects enable row level security;`)
    const photoMigration=fs.readdirSync(path.join(root,'supabase/migrations')).filter(x=>/^\d+_review_photo_authority\.sql$/.test(x))
    assert.equal(photoMigration.length,1)
    sql(fs.readFileSync(path.join(root,'supabase/migrations',photoMigration[0]),'utf8'))
    const payload = (subjectType, suffix, ratingUnits=8) => JSON.stringify({subjectType,ratingUnits,comment:'Good',quickTags:[],actionId:`80000000-0000-4000-8000-00000000000${suffix}`})
    const pair = (order, a,b) => `public.marketplace_submit_order_review_pair('${order}','${a}'::jsonb,'${b}'::jsonb)`
    const withPhotos=(order,a,b,count)=>`public.marketplace_submit_order_review_with_photos('${order}','${a}'::jsonb,'${b}'::jsonb,${count})`
    const a=payload('resale_seller',1), b=payload('resale_product',2)
    const call=withPhotos(resaleOrder,a,b,1)
    const deny=(actor,statement,state)=>sql(`do $$ begin perform set_config('request.jwt.claim.sub','${actor}',false); set role authenticated; begin perform ${statement}; raise exception 'expected rejection'; exception when sqlstate '${state}' then null; end; reset role; end $$;`)
    deny(buyer,call,'23514')
    assert.equal(sql('select count(*) from marketplace_private.reviews;').trim(),'0')
    assert.equal(sql('select count(*) from marketplace_private.review_commands;').trim(),'0')
    assert.equal(sql('select count(*) from marketplace_private.review_photo_sets;').trim(),'0')
    const objectPath=`${buyer}/${resaleOrder}/${JSON.parse(b).actionId}/1.webp`
    sql(`insert into storage.objects(bucket_id,name) values('review-photos','${objectPath}');`)
    deny(other,call,'23514')
    assert.match(sql(`${asBuyer} select ${call}; reset role;`),/resale_product/)
    assert.match(sql(`${asBuyer} select ${call}; reset role;`),/"idempotent": true/)
    deny(buyer,withPhotos(resaleOrder,a,b,0),'23505')
    assert.equal(sql('select count(*) from marketplace_private.reviews;').trim(),'2')
    assert.equal(sql('select count(*) from marketplace_private.review_photos;').trim(),'1')
    const shopCall=withPhotos(shopOrder,payload('shop',3),payload('shop_product',4),0)
    sql(`${asBuyer} select ${shopCall}; reset role;`)
    assert.equal(sql('select count(*) from marketplace_private.reviews;').trim(),'4')
    assert.equal(sql('select count(*) from marketplace_private.review_photo_sets;').trim(),'2')
    const reviewId=sql(`select id from marketplace_private.reviews where subject_type='resale_product';`).trim()
    const publicIds=sql(`set role anon; select public.marketplace_get_review_photo_ids('${reviewId}'); reset role;`)
    assert.match(publicIds,/"slot": 1/)
    assert.ok(!publicIds.includes(objectPath))
    sql(`update marketplace_private.reviews set moderation_status='hidden' where id='${reviewId}';`)
    assert.equal(sql(`select public.marketplace_get_review_photo_ids('${reviewId}');`).trim(),'[]')
    assert.equal(sql("select has_function_privilege('anon','public.marketplace_submit_order_review_with_photos(uuid,jsonb,jsonb,integer)','execute');").trim(),'f')
    assert.equal(sql("select has_table_privilege('authenticated','marketplace_private.review_photos','select');").trim(),'f')
    console.log('PASS review photo fixture: missing upload rollback, replay, zero photos, ownership, moderation and private paths')
  } finally {
    if (started) run('pg_ctl', ['-D', data, 'stop', '-m', 'fast'])
    fs.rmSync(folder, { recursive: true, force: true })
  }
}
main().catch((error) => {
  console.error(error.stack || error.message)
  process.exitCode = 1
})
