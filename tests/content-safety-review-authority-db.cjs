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
const run = (name, args, input) => {
  const result = spawnSync(bin(name), args, {
    input,
    env,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30000,
    ...(name === 'pg_ctl' ? { stdio: ['ignore', 'ignore', 'ignore'] } : {}),
  })
  assert.equal(
    result.status,
    0,
    `${name}: ${result.stderr || result.error?.message}`
  )
  return result.stdout
}
const nextPort = () =>
  new Promise((resolve) => {
    const server = net.createServer()
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })

async function main() {
  const port = await nextPort(),
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'uu-content-safety-review-'))
  const data = path.join(folder, 'data'),
    args = [
      '-X',
      '-v',
      'ON_ERROR_STOP=1',
      '-At',
      '-h',
      '127.0.0.1',
      '-p',
      String(port),
      '-U',
      'content_safety',
      '-d',
      'postgres',
    ]
  let started = false
  try {
    run('initdb', [
      '-D',
      data,
      '-U',
      'content_safety',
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
      '-t',
      '25',
      'start',
    ])
    started = true
    const sql = (source) => run('psql', args, source)
    const buyer = '10000000-0000-4000-8000-000000000001',
      seller = '20000000-0000-4000-8000-000000000002',
      outsider = '30000000-0000-4000-8000-000000000003'
    const resale = '50000000-0000-4000-8000-000000000005',
      product = '60000000-0000-4000-8000-000000000006'
    const orders = [
      '70000000-0000-4000-8000-000000000007',
      '70000000-0000-4000-8000-000000000008',
      '70000000-0000-4000-8000-000000000009',
      '70000000-0000-4000-8000-000000000010',
    ]
    sql(`create extension if not exists pgcrypto; create schema auth; create schema marketplace_private; create role anon noinherit; create role authenticated noinherit; create role service_role noinherit;
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      create function auth.jwt() returns jsonb language sql stable as $$select jsonb_build_object('role',nullif(current_setting('request.jwt.claim.role',true),''))$$;
      create table public.profiles(id uuid primary key,display_name text); create table public.shops(id uuid primary key,owner_id uuid unique references public.profiles(id));
      create table public.listings(id uuid primary key,seller_id uuid references public.profiles(id),listing_channel text,title text not null default 'Draft title',description text not null default 'Draft description',published_at timestamptz);
      create table public.orders(id uuid primary key,buyer_id uuid references public.profiles(id),seller_id uuid references public.profiles(id),listing_id uuid references public.listings(id),lifecycle_status text,payment_status text,terms_snapshot jsonb);
      create table public.transaction_events(id uuid primary key default gen_random_uuid(),order_id uuid,event_type text,created_at timestamptz);
      create table marketplace_private.external_exchanges(order_id uuid primary key,disputed_at timestamptz); create table marketplace_private.protection_cases(order_id uuid primary key,state text);
      create function marketplace_private.is_verified_user() returns boolean language sql stable security definer set search_path='' as $$select auth.uid() is not null$$;
      insert into public.profiles values('${buyer}','Buyer'),('${seller}','Seller'),('${outsider}','Outsider'); insert into public.shops values('40000000-0000-4000-8000-000000000004','${seller}'); insert into public.listings(id,seller_id,listing_channel,title,description) values('${resale}','${seller}','resale','Draft title','Draft description'),('${product}','${seller}','shop','Product title','Product description');
      insert into public.orders select x,'${buyer}','${seller}','${resale}','completed','paid',jsonb_build_object('terms',jsonb_build_object('fulfillment','on_campus')) from unnest(array['${orders.join("','")}']::uuid[]) x;
      insert into public.transaction_events(order_id,event_type,created_at) select id,'order_completed',clock_timestamp() from public.orders;`)
    const migration = (file) =>
      sql(fs.readFileSync(path.join(root, 'supabase/migrations', file), 'utf8'))
    for (const file of [
      '20261126100728_rating_review_authority_foundation.sql',
      '20261126204612_rating_review_public_read_and_replies.sql',
      '20261127010426_rating_review_comment_200_limit.sql',
      '20261129081734_review_pair_authority.sql',
    ])
      migration(file)
    sql(
      `create schema storage; create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]); create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text,unique(bucket_id,name)); alter table storage.objects enable row level security;`
    )
    for (const file of [
      '20261129103533_review_photo_authority.sql',
      '20261129104425_review_photo_transport.sql',
      '20261129201659_review_photo_lifecycle.sql',
      '20261130095604_review_remaining_product_photos.sql',
      '20261204090431_review_content_safety_write_authority.sql',
      '20261204092121_content_safety_listing_publication_authority.sql',
    ])
      migration(file)
    const as = (actor) =>
      `select set_config('request.jwt.claim.sub','${actor}',false); set role authenticated;`
    const deny = (actor, statement, state = '23514') =>
      sql(
        `do $$ begin perform set_config('request.jwt.claim.sub','${actor}',false); set role authenticated; begin perform ${statement}; raise exception 'expected denial'; exception when sqlstate '${state}' then null; end; reset role; end $$;`
      )
    const digest = (text) =>
      `encode(sha256(convert_to('${text.replace(/'/g, "''")}', 'UTF8')),'hex')`
    const receipt = (owner, surface, key, text) =>
      sql(
        `set role service_role; select public.marketplace_record_content_safety_text('${owner}','${surface}','${key}',${digest(text)},'uu-public-content-draft-1','allow',clock_timestamp(),clock_timestamp()+interval '10 minutes'); reset role;`
      )
    const payload = (type, action, text = 'Good') =>
      JSON.stringify({
        subjectType: type,
        ratingUnits: 8,
        comment: text,
        quickTags: [],
        actionId: action,
      })
    const service = payload(
        'resale_seller',
        '80000000-0000-4000-8000-000000000001'
      ),
      productReview = payload(
        'resale_product',
        '80000000-0000-4000-8000-000000000002'
      )
    const pair = (order) =>
      `public.marketplace_submit_order_review_pair('${order}','${service}'::jsonb,'${productReview}'::jsonb)`

    assert.equal(
      sql(
        "select has_function_privilege('authenticated','public.marketplace_record_content_safety_text(uuid,text,text,text,text,text,timestamptz,timestamptz)','execute');"
      ).trim(),
      'f'
    )
    assert.equal(
      sql(
        "select has_function_privilege('service_role','public.marketplace_record_content_safety_text(uuid,text,text,text,text,text,timestamptz,timestamptz)','execute');"
      ).trim(),
      't'
    )
    sql(
      `do $$ begin update public.listings set published_at=clock_timestamp() where id='${resale}'; raise exception 'expected listing safety denial'; exception when sqlstate '23514' then null; end $$;`
    )
    receipt(
      seller,
      'listing_text',
      `${resale}:public_text`,
      'Draft title\nDraft description'
    )
    sql(
      `update public.listings set published_at=clock_timestamp() where id='${resale}';`
    )
    sql(
      `do $$ begin update public.listings set title='Changed title' where id='${resale}'; raise exception 'expected listing text denial'; exception when sqlstate '23514' then null; end $$;`
    )
    receipt(
      seller,
      'listing_text',
      `${resale}:public_text`,
      'Changed title\nDraft description'
    )
    sql(
      `update public.listings set title='Changed title' where id='${resale}';`
    )
    assert.equal(
      sql(
        "select has_function_privilege('authenticated','public.marketplace_review_content_safety_status()','execute');"
      ).trim(),
      't'
    )
    assert.match(
      sql(
        `${as(buyer)} select public.marketplace_review_content_safety_status(); reset role;`
      ),
      /\bt\b/
    )
    deny(buyer, pair(orders[0]))
    receipt(buyer, 'review_text', `${orders[0]}:resale_seller`, 'Good')
    receipt(buyer, 'review_text', `${orders[0]}:resale_product`, 'Good')
    assert.match(
      sql(`${as(buyer)} select ${pair(orders[0])}; reset role;`),
      /resale_product/
    )
    assert.match(
      sql(`${as(buyer)} select ${pair(orders[0])}; reset role;`),
      /"idempotent": true/
    )
    assert.equal(
      sql(
        `select count(*) from marketplace_private.reviews where order_id='${orders[0]}';`
      ).trim(),
      '2'
    )
    deny(
      outsider,
      `public.marketplace_review_content_preflight('${orders[0]}','resale_seller',8,'Good','[]'::jsonb,'81000000-0000-4000-8000-000000000001')`,
      '42501'
    )
    deny(
      buyer,
      `public.marketplace_review_content_preflight('${orders[1]}','resale_seller',8,'Good','["not allowed"]'::jsonb,'81000000-0000-4000-8000-000000000002')`
    )
    // A valid receipt which has expired cannot be replayed at a direct RPC write boundary.
    receipt(buyer, 'review_text', `${orders[1]}:resale_seller`, 'Good')
    sql(
      `update marketplace_private.content_safety_text_receipts set checked_at=clock_timestamp()-interval '20 minutes',expires_at=clock_timestamp()-interval '10 minutes' where owner_id='${buyer}' and subject_key='${orders[1]}:resale_seller';`
    )
    deny(
      buyer,
      `public.marketplace_submit_order_review('${orders[1]}','resale_seller',8,'Good','[]'::jsonb,'81000000-0000-4000-8000-000000000003')`
    )
    // Photo submission calls the same pair authority; an incomplete/unapproved product cannot leave a half pair.
    const photoService = payload(
        'resale_seller',
        '82000000-0000-4000-8000-000000000001'
      ),
      photoProduct = payload(
        'resale_product',
        '82000000-0000-4000-8000-000000000002'
      )
    const photoAction = JSON.parse(photoProduct).actionId,
      hash = 'a'.repeat(64),
      photoPath = `${buyer}/${orders[2]}/${photoAction}/1.webp`
    assert.match(
      sql(
        `${as(buyer)} select public.marketplace_prepare_review_photo_upload('${orders[2]}','resale_product','${photoAction}',1,'${hash}'); reset role;`
      ),
      /\bt\b/
    )
    sql(
      `insert into storage.objects(bucket_id,name) values('review-photos','${photoPath}');`
    )
    assert.match(
      sql(
        `${as(buyer)} select public.marketplace_commit_review_photo_upload('${orders[2]}','${photoAction}',1,'${hash}'); reset role;`
      ),
      /\bt\b/
    )
    deny(
      buyer,
      `public.marketplace_submit_order_review_with_photos('${orders[2]}','${photoService}'::jsonb,'${photoProduct}'::jsonb,1)`
    )
    assert.equal(
      sql(
        `select count(*) from marketplace_private.reviews where order_id='${orders[2]}';`
      ).trim(),
      '0'
    )
    receipt(buyer, 'review_text', `${orders[2]}:resale_seller`, 'Good')
    receipt(buyer, 'review_text', `${orders[2]}:resale_product`, 'Good')
    assert.match(
      sql(
        `${as(buyer)} select public.marketplace_submit_order_review_with_photos('${orders[2]}','${photoService}'::jsonb,'${photoProduct}'::jsonb,1); reset role;`
      ),
      /resale_product/
    )
    assert.equal(
      sql(
        `select count(*) from marketplace_private.review_photos where order_id='${orders[2]}';`
      ).trim(),
      '1'
    )
    // Partial historical order: existing service review remains; missing product needs its own approved receipt.
    const oldService = '83000000-0000-4000-8000-000000000001',
      remaining = '83000000-0000-4000-8000-000000000002',
      remainingPayload = payload('resale_product', remaining, 'Product')
    receipt(buyer, 'review_text', `${orders[3]}:resale_seller`, 'Service')
    sql(
      `${as(buyer)} select public.marketplace_submit_order_review('${orders[3]}','resale_seller',8,'Service','[]'::jsonb,'${oldService}'); reset role;`
    )
    assert.match(
      sql(
        `${as(buyer)} select public.marketplace_prepare_review_photo_upload('${orders[3]}','resale_product','${remaining}',1,'${'b'.repeat(64)}'); reset role;`
      ),
      /\bt\b/
    )
    sql(
      `insert into storage.objects(bucket_id,name) values('review-photos','${buyer}/${orders[3]}/${remaining}/1.webp');`
    )
    sql(
      `${as(buyer)} select public.marketplace_commit_review_photo_upload('${orders[3]}','${remaining}',1,'${'b'.repeat(64)}'); reset role;`
    )
    deny(
      buyer,
      `public.marketplace_submit_remaining_product_review_with_photos('${orders[3]}','${remainingPayload}'::jsonb,1)`
    )
    receipt(buyer, 'review_text', `${orders[3]}:resale_product`, 'Product')
    assert.match(
      sql(
        `${as(buyer)} select public.marketplace_submit_remaining_product_review_with_photos('${orders[3]}','${remainingPayload}'::jsonb,1); reset role;`
      ),
      /resale_product/
    )
    const reviewId = sql(
      `select id from marketplace_private.reviews where order_id='${orders[0]}' and subject_type='resale_seller';`
    ).trim()
    deny(
      seller,
      `public.marketplace_submit_review_reply('${reviewId}','Thanks')`
    )
    receipt(seller, 'review_reply', reviewId, 'Thanks')
    assert.match(
      sql(
        `${as(seller)} select public.marketplace_submit_review_reply('${reviewId}','Thanks'); reset role;`
      ),
      /Thanks/
    )
    deny(
      outsider,
      `public.marketplace_submit_review_reply('${reviewId}','Other')`,
      '42501'
    )
    console.log(
      'PASS content-safety isolated PostgreSQL: ACL/status, Listing publication/edit trigger, direct RPC receipt enforcement, expiry, fixed tags, pair idempotency, photo transaction, remaining product transaction and reply protection'
    )
  } finally {
    if (started)
      run('pg_ctl', ['-D', data, '-w', '-t', '25', 'stop', '-m', 'fast'])
    fs.rmSync(folder, { recursive: true, force: true })
  }
}
main().catch((error) => {
  console.error(error.stack || error.message)
  process.exitCode = 1
})
