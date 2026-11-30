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
    ...(name === 'pg_ctl' ? { stdio: ['ignore', 'ignore', 'ignore'] } : {}),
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
      '-w', '-t', '25', 'start',
    ])
    started = true
    const sql = (source) => run('psql', args, source)
    // Quiet psql suppresses SET/RESET command tags. SET (rather than
    // SELECT set_config) also avoids an extra row before the JSON payload.
    // Parse the entire single result strictly; never discard unexpected output.
    const claimCleanup = (lease) => {
      const output = run('psql', [...args, '-q'], `set request.jwt.claim.role = 'service_role'; set role service_role; select public.marketplace_claim_review_photo_cleanup(10,'${lease}'); reset role;`)
      const rows = JSON.parse(output.trim())
      assert.ok(Array.isArray(rows), 'Cleanup RPC must return a JSON array')
      return rows
    }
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
      create function auth.jwt() returns jsonb language sql stable as $$select jsonb_build_object('role',nullif(current_setting('request.jwt.claim.role',true),''))$$;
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
    const transportMigration=fs.readdirSync(path.join(root,'supabase/migrations')).filter(x=>/^\d+_review_photo_transport\.sql$/.test(x))
    assert.equal(transportMigration.length,1)
    sql(fs.readFileSync(path.join(root,'supabase/migrations',transportMigration[0]),'utf8'))
    const lifecycleMigration=fs.readdirSync(path.join(root,'supabase/migrations')).filter(x=>/^\d+_review_photo_lifecycle\.sql$/.test(x))
    assert.equal(lifecycleMigration.length,1)
    sql(fs.readFileSync(path.join(root,'supabase/migrations',lifecycleMigration[0]),'utf8'))
    const remainingMigration=fs.readdirSync(path.join(root,'supabase/migrations')).filter(x=>/^\d+_review_remaining_product_photos\.sql$/.test(x))
    assert.equal(remainingMigration.length,1)
    sql(fs.readFileSync(path.join(root,'supabase/migrations',remainingMigration[0]),'utf8'))
    const payload = (subjectType, suffix, ratingUnits=8) => JSON.stringify({subjectType,ratingUnits,comment:'Good',quickTags:[],actionId:`80000000-0000-4000-8000-00000000000${suffix}`})
    const withPhotos=(order,a,b,count)=>`public.marketplace_submit_order_review_with_photos('${order}','${a}'::jsonb,'${b}'::jsonb,${count})`
    const a=payload('resale_seller',1), b=payload('resale_product',2)
    const call=withPhotos(resaleOrder,a,b,1)
    const deny=(actor,statement,state)=>sql(`do $$ begin perform set_config('request.jwt.claim.sub','${actor}',false); set role authenticated; begin perform ${statement}; raise exception 'expected rejection'; exception when sqlstate '${state}' then null; end; reset role; end $$;`)
    const prepare=(order,action,slot,hash)=>`public.marketplace_prepare_review_photo_upload('${order}','resale_product','${action}',${slot},'${hash}')`
    const action=JSON.parse(b).actionId
    const reserve=prepare(resaleOrder,action,1,'a'.repeat(64))
    deny(other,reserve,'42501')
    assert.match(sql(`${asBuyer} select ${reserve}; reset role;`),/\bt\b/)
    assert.match(sql(`${asBuyer} select ${reserve}; reset role;`),/\bt\b/)
    deny(buyer,prepare(resaleOrder,action,1,'b'.repeat(64)),'23505')
    deny(buyer,prepare(resaleOrder,JSON.parse(a).actionId,2,'a'.repeat(64)),'23505')
    deny(buyer,prepare(resaleOrder,action,7,'a'.repeat(64)),'23514')
    assert.equal(sql('select count(*) from marketplace_private.review_photo_upload_slots;').trim(),'1')
    deny(buyer,call,'23514')
    assert.equal(sql('select count(*) from marketplace_private.reviews;').trim(),'0')
    assert.equal(sql('select count(*) from marketplace_private.review_commands;').trim(),'0')
    assert.equal(sql('select count(*) from marketplace_private.review_photo_sets;').trim(),'0')
    const objectPath=`${buyer}/${resaleOrder}/${JSON.parse(b).actionId}/1.webp`
    sql(`insert into storage.objects(bucket_id,name) values('review-photos','${objectPath}');`)
    const commit=`public.marketplace_commit_review_photo_upload('${resaleOrder}','${action}',1,'${'a'.repeat(64)}')`
    assert.match(sql(`${asBuyer} select ${commit}; reset role;`),/\bt\b/)
    deny(other,call,'23514')
    assert.match(sql(`${asBuyer} select ${call}; reset role;`),/resale_product/)
    assert.match(sql(`${asBuyer} select ${call}; reset role;`),/"idempotent": true/)
    // A photo-bearing submission declares an exact 1–6 photo manifest. Zero
    // photos must use the ordinary pair submission path, even on an idempotent
    // retry with an existing action id.
    deny(buyer,withPhotos(resaleOrder,a,b,0),'23514')
    assert.equal(sql('select count(*) from marketplace_private.reviews;').trim(),'2')
    assert.equal(sql('select count(*) from marketplace_private.review_photos;').trim(),'1')
    assert.equal(sql("select state from marketplace_private.review_photo_upload_batches where order_id='70000000-0000-4000-8000-000000000007';").trim(),'submitted')
    const shopCall=`public.marketplace_submit_order_review_pair('${shopOrder}','${payload('shop',3)}'::jsonb,'${payload('shop_product',4)}'::jsonb)`
    deny(buyer,withPhotos(shopOrder,payload('shop',3),payload('shop_product',4),0),'23514')
    sql(`${asBuyer} select ${shopCall}; reset role;`)
    assert.equal(sql('select count(*) from marketplace_private.reviews;').trim(),'4')
    assert.equal(sql('select count(*) from marketplace_private.review_photo_sets;').trim(),'1')
    const reviewId=sql(`select id from marketplace_private.reviews where subject_type='resale_product';`).trim()
    deny(buyer,reserve,'42501')
    const photoId=sql('select id from marketplace_private.review_photos;').trim()
    const publicUrls=sql(`set role anon; select public.marketplace_get_review_photo_urls(array['${reviewId}'::uuid]); reset role;`)
    assert.ok(publicUrls.includes(`/api/reviews/photos/${photoId}?reviewId=${reviewId}`))
    assert.ok(!publicUrls.includes(objectPath))
    assert.equal(sql("select has_function_privilege('anon','public.marketplace_get_review_photo_path(uuid,uuid)','execute');").trim(),'f')
    assert.equal(sql("select has_function_privilege('authenticated','public.marketplace_get_review_photo_path(uuid,uuid)','execute');").trim(),'f')
    assert.equal(sql("select has_function_privilege('service_role','public.marketplace_get_review_photo_path(uuid,uuid)','execute');").trim(),'t')
    assert.equal(sql(`select public.marketplace_get_review_photo_path('${reviewId}','${photoId}');`).trim(),objectPath)
    const publicIds=sql(`set role anon; select public.marketplace_get_review_photo_ids('${reviewId}'); reset role;`)
    assert.match(publicIds,/"slot": 1/)
    assert.ok(!publicIds.includes(objectPath))
    sql(`update marketplace_private.reviews set moderation_status='hidden' where id='${reviewId}';`)
    assert.equal(sql(`select public.marketplace_get_review_photo_ids('${reviewId}');`).trim(),'[]')
    assert.equal(sql(`select public.marketplace_get_review_photo_path('${reviewId}','${photoId}') is null;`).trim(),'t')
    assert.deepEqual(JSON.parse(sql(`select public.marketplace_get_review_photo_urls(array['${reviewId}'::uuid]);`).trim()),{[reviewId]:[]})
    assert.equal(sql("select has_function_privilege('anon','public.marketplace_submit_order_review_with_photos(uuid,jsonb,jsonb,integer)','execute');").trim(),'f')
    assert.equal(sql("select has_table_privilege('authenticated','marketplace_private.review_photos','select');").trim(),'f')
    const cancelledAction='80000000-0000-4000-8000-000000000009'
    const cancelledOrder='70000000-0000-4000-8000-000000000009'
    sql(`insert into public.orders values('${cancelledOrder}','${buyer}','${seller}','${product}','completed','paid'); insert into public.transaction_events(order_id,event_type,created_at) values('${cancelledOrder}','order_completed',clock_timestamp());`)
    const cancelledHash='c'.repeat(64)
    const cancelledPrepare=prepare(cancelledOrder,cancelledAction,1,cancelledHash).replace("'resale_product'","'shop_product'")
    assert.match(sql(`${asBuyer} select ${cancelledPrepare}; reset role;`),/\bt\b/)
    const cancel=`public.marketplace_cancel_review_photo_upload('${cancelledOrder}','${cancelledAction}')`
    assert.match(sql(`${asBuyer} select ${cancel}; reset role;`),/"cancelled": true/)
    assert.equal(sql(`select state from marketplace_private.review_photo_upload_slots where order_id='${cancelledOrder}' and slot=1;`).trim(),'cancelled')
    assert.equal(sql('select count(*) from marketplace_private.review_photo_cleanup_queue;').trim(),'1')
    deny(buyer,`public.marketplace_commit_review_photo_upload('${cancelledOrder}','${cancelledAction}',1,'${cancelledHash}')`,'23505')
    const cancelledPath=`${buyer}/${cancelledOrder}/${cancelledAction}/1.webp`
    sql(`insert into storage.objects(bucket_id,name) values('review-photos','${cancelledPath}'); update marketplace_private.review_photo_cleanup_queue set not_before=clock_timestamp();`)
    const cleanupLease='90000000-0000-4000-8000-000000000001'
    assert.equal(sql("select has_function_privilege('authenticated','public.marketplace_claim_review_photo_cleanup(integer,uuid)','execute');").trim(),'f')
    assert.equal(sql("select has_function_privilege('anon','public.marketplace_claim_review_photo_cleanup(integer,uuid)','execute');").trim(),'f')
    assert.equal(sql("select has_function_privilege('service_role','public.marketplace_claim_review_photo_cleanup(integer,uuid)','execute');").trim(),'t')
    const claimed=claimCleanup(cleanupLease)
    assert.equal(claimed.length,1)
    assert.equal(claimed[0].path,cancelledPath)
    sql(`delete from storage.objects where bucket_id='review-photos' and name='${cancelledPath}';`)
    sql(`select set_config('request.jwt.claim.role','service_role',false); set role service_role; select public.marketplace_finish_review_photo_cleanup('${cancelledOrder}','${cancelledAction}',1,'${cleanupLease}'); reset role;`)
    assert.equal(sql('select count(*) from marketplace_private.review_photo_cleanup_queue;').trim(),'0')
    assert.deepEqual(claimCleanup(cleanupLease),[])
    const replacementAction='80000000-0000-4000-8000-000000000010'
    const replacementPrepare=prepare(cancelledOrder,replacementAction,1,'d'.repeat(64)).replace("'resale_product'","'shop_product'")
    assert.match(sql(`${asBuyer} select ${replacementPrepare}; reset role;`),/\bt\b/)
    assert.equal(sql(`select count(*) from marketplace_private.review_photo_upload_slots where order_id='${cancelledOrder}';`).trim(),'2')
    assert.match(sql(`${asBuyer} select public.marketplace_cancel_review_photo_upload('${cancelledOrder}','${replacementAction}'); reset role;`),/"cancelled": true/)
    const retryPath=`${buyer}/${cancelledOrder}/${replacementAction}/1.webp`
    sql(`insert into storage.objects(bucket_id,name) values('review-photos','${retryPath}'); update marketplace_private.review_photo_cleanup_queue set not_before=clock_timestamp();`)
    const abandonedLease='90000000-0000-4000-8000-000000000002'
    const firstClaim=claimCleanup(abandonedLease)
    assert.equal(firstClaim.length,1)
    sql(`update marketplace_private.review_photo_cleanup_queue set lease_expires_at=clock_timestamp()-interval '1 second';`)
    const retryLease='90000000-0000-4000-8000-000000000003'
    const retryClaim=claimCleanup(retryLease)
    assert.equal(retryClaim.length,1)
    assert.equal(retryClaim[0].path,retryPath)
    sql(`delete from storage.objects where bucket_id='review-photos' and name='${retryPath}';`)
    sql(`select set_config('request.jwt.claim.role','service_role',false); set role service_role; select public.marketplace_finish_review_photo_cleanup('${cancelledOrder}','${replacementAction}',1,'${retryLease}'); reset role;`)
    assert.equal(sql('select count(*) from marketplace_private.review_photo_cleanup_queue;').trim(),'0')
    deny(buyer,`public.marketplace_cancel_review_photo_upload('${resaleOrder}','${action}')`,'23505')
    // Legacy partial orders: service review remains unchanged; product and photos are atomic.
    assert.equal(sql("select has_function_privilege('anon','public.marketplace_submit_remaining_product_review_with_photos(uuid,jsonb,integer)','execute');").trim(),'f')
    assert.equal(sql("select has_function_privilege('authenticated','public.marketplace_submit_remaining_product_review_with_photos(uuid,jsonb,integer)','execute');").trim(),'t')
    for (const channel of ['resale','shop']) {
      const ord=channel==='shop'?'70000000-0000-4000-8000-000000000011':'70000000-0000-4000-8000-000000000012'
      const serviceType=channel==='shop'?'shop':'resale_seller'
      const productType=channel==='shop'?'shop_product':'resale_product'
      const serviceAction=channel==='shop'?'81000000-0000-4000-8000-000000000011':'81000000-0000-4000-8000-000000000012'
      const productAction=channel==='shop'?'82000000-0000-4000-8000-000000000011':'82000000-0000-4000-8000-000000000012'
      const oldAction=channel==='shop'?'83000000-0000-4000-8000-000000000011':'83000000-0000-4000-8000-000000000012'
      const productInput=JSON.stringify({subjectType:productType,ratingUnits:9,comment:'Partial',quickTags:[],actionId:productAction})
      const remaining=(count)=>`public.marketplace_submit_remaining_product_review_with_photos('${ord}','${productInput}'::jsonb,${count})`
      const prep=(actionId)=>`public.marketplace_prepare_review_photo_upload('${ord}','${productType}','${actionId}',1,'${'e'.repeat(64)}')`
      sql(`insert into public.orders values('${ord}','${buyer}','${seller}','${channel==='shop'?product:resale}','completed','paid'); insert into public.transaction_events(order_id,event_type,created_at) values('${ord}','order_completed',clock_timestamp());`)
      deny(other,remaining(1),'23514')
      deny(buyer,remaining(0),'23514')
      deny(buyer,remaining(1),'23514') // service absent, product rollback
      assert.equal(sql(`select count(*) from marketplace_private.reviews where order_id='${ord}';`).trim(),'0')
      sql(`${asBuyer} select public.marketplace_submit_order_review('${ord}','${serviceType}',8,'Original','[]'::jsonb,'${serviceAction}'); reset role;`)
      const serviceBefore=sql(`select row_to_json(r) from marketplace_private.reviews r where order_id='${ord}' and subject_type='${serviceType}';`).trim()
      assert.match(sql(`${asBuyer} select ${prep(oldAction)}; reset role;`),/\bt\b/)
      sql(`${asBuyer} select public.marketplace_cancel_review_photo_upload('${ord}','${oldAction}'); reset role;`)
      const oldPath=`${buyer}/${ord}/${oldAction}/1.webp`
      sql(`insert into storage.objects(bucket_id,name) values('review-photos','${oldPath}');`)
      assert.match(sql(`${asBuyer} select ${prep(productAction)}; reset role;`),/\bt\b/)
      deny(buyer,remaining(1),'23514') // incomplete upload: no product row or command
      assert.equal(sql(`select count(*) from marketplace_private.reviews where order_id='${ord}';`).trim(),'1')
      const newPath=`${buyer}/${ord}/${productAction}/1.webp`
      sql(`insert into storage.objects(bucket_id,name) values('review-photos','${newPath}');`)
      sql(`${asBuyer} select public.marketplace_commit_review_photo_upload('${ord}','${productAction}',1,'${'e'.repeat(64)}'); reset role;`)
      assert.match(sql(`${asBuyer} select ${remaining(1)}; reset role;`),/"idempotent": false/)
      assert.match(sql(`${asBuyer} select ${remaining(1)}; reset role;`),/"idempotent": true/)
      deny(buyer,remaining(2),'23505')
      assert.equal(sql(`select row_to_json(r) from marketplace_private.reviews r where order_id='${ord}' and subject_type='${serviceType}';`).trim(),serviceBefore)
      assert.equal(sql(`select count(*) from marketplace_private.reviews where order_id='${ord}';`).trim(),'2')
      assert.equal(sql(`select count(*) from marketplace_private.review_photos where order_id='${ord}' and object_path='${newPath}';`).trim(),'1')
      const id=sql(`select id from marketplace_private.reviews where order_id='${ord}' and subject_type='${productType}';`).trim()
      assert.match(sql(`set role anon; select public.marketplace_get_review_photo_ids('${id}'); reset role;`),/"slot": 1/)
      sql(`update marketplace_private.review_photo_cleanup_queue set not_before=clock_timestamp() where order_id='${ord}';`)
      const lease='94000000-0000-4000-8000-000000000001'
      const claimedOld=claimCleanup(lease)
      assert.equal(claimedOld.length,1); assert.equal(claimedOld[0].path,oldPath)
      sql(`delete from storage.objects where bucket_id='review-photos' and name='${oldPath}';`)
      sql(`select set_config('request.jwt.claim.role','service_role',false); set role service_role; select public.marketplace_finish_review_photo_cleanup('${ord}','${oldAction}',1,'${lease}'); reset role;`)
      assert.equal(sql(`select count(*) from storage.objects where name='${newPath}';`).trim(),'1')
    }
    console.log('PASS review photo transport/lifecycle fixture: reservation bounds, uploaded commit, cancellation, replacement, frozen manifests, private paths, moderation, atomic pair and zero photos')
  } finally {
    if (started) run('pg_ctl', ['-D', data, '-w', '-t', '25', 'stop', '-m', 'fast'])
    else if (fs.existsSync(path.join(data, 'postmaster.pid'))) run('pg_ctl', ['-D', data, '-w', '-t', '25', 'stop', '-m', 'fast'])
    fs.rmSync(folder, { recursive: true, force: true })
  }
}
main().catch((error) => {
  console.error(error.stack || error.message)
  process.exitCode = 1
})
