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
    path.join(os.tmpdir(), 'uu-listing-import-phase2-db-')
  )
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
    const sql = (text) => run('psql', args, text)
    sql(`
      create extension if not exists pgcrypto;
      create schema auth; create schema marketplace_private;
      create role anon noinherit; create role authenticated noinherit; create role service_role noinherit;
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      create table public.profiles(id uuid primary key);
      create table public.shops(id uuid primary key, owner_id uuid not null unique references public.profiles(id));
      create table public.listings(id uuid primary key default gen_random_uuid(), seller_id uuid not null references public.profiles(id), listing_channel text not null default 'resale', status text not null default 'available', title text, category text, price_cents bigint, published_at timestamptz);
      create function marketplace_private.is_verified_user() returns boolean language sql stable security definer set search_path='' as $$ select auth.uid() is not null and coalesce(current_setting('test.verified',true),'true')='true' $$;
      create function marketplace_private.is_shop_operator(owner uuid) returns boolean language sql stable security definer set search_path='' as $$ select owner=auth.uid() and exists(select 1 from public.shops where owner_id=owner) $$;
      insert into public.profiles values ('10000000-0000-4000-8000-000000000001'),('20000000-0000-4000-8000-000000000002');
      insert into public.shops values ('30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001'),('30000000-0000-4000-8000-000000000004','20000000-0000-4000-8000-000000000002');
    `)
    for (const file of [
      '20261119110000_listing_import_batch_foundation.sql',
      '20261119150000_listing_import_row_execution.sql',
      '20261120100000_listing_import_image_urls.sql',
    ]) {
      sql(fs.readFileSync(path.join(root, 'supabase/migrations', file), 'utf8'))
    }
    sql(`
      create table marketplace_private.shop_inventory (
        listing_id uuid primary key references public.listings(id),
        shop_id uuid not null references public.shops(id),
        owner_id uuid not null references public.profiles(id),
        on_hand_quantity integer not null check (on_hand_quantity >= 0),
        reserved_quantity integer not null default 0 check (reserved_quantity >= 0),
        revision bigint not null default 1,
        updated_at timestamptz not null default clock_timestamp()
      );
      create table marketplace_private.shop_inventory_adjustments (
        id uuid primary key default gen_random_uuid(),
        inventory_listing_id uuid not null references marketplace_private.shop_inventory(listing_id),
        listing_id uuid not null references public.listings(id),
        shop_id uuid not null references public.shops(id),
        actor_id uuid references public.profiles(id),
        action_id uuid not null,
        reason text not null check (reason in ('initial_backfill','creation_initialization','manual_adjustment')),
        delta integer not null check (delta <> 0),
        before_on_hand_quantity integer not null,
        after_on_hand_quantity integer not null,
        created_at timestamptz not null default clock_timestamp(),
        unique (inventory_listing_id, action_id)
      );
    `)
    sql(
      fs.readFileSync(
        path.join(
          root,
          'supabase/migrations/20261126085250_listing_import_shop_quantity_inventory.sql'
        ),
        'utf8'
      )
    )
    sql(
      fs.readFileSync(
        path.join(
          root,
          'supabase/migrations/20261126110000_shop_import_source_line_ambiguity_fix.sql'
        ),
        'utf8'
      )
    )
    sql(
      fs.readFileSync(
        path.join(
          root,
          'supabase/migrations/20261126093225_shop_import_duplicate_preview.sql'
        ),
        'utf8'
      )
    )
    const owner =
      "select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false); set role authenticated;"
    const rows = `'[{"line":2,"title":"Delivery product","description":"Valid","priceCents":100,"category":"Books","condition":"good","fulfillment":"DELIVERY","paymentMethod":"interac_etransfer","estimatedDeliveryFeeCents":0,"imageUrls":["https://images.example.com/product.jpg"]}]'::jsonb`
    sql(`do $$ begin
      perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false); set role authenticated;
      begin perform public.marketplace_create_listing_import_batch('resale',gen_random_uuid(),'[{"line":2,"title":"Missing image","description":"Valid","priceCents":100,"category":"Books","condition":"good","fulfillment":"DELIVERY","paymentMethod":"interac_etransfer","estimatedDeliveryFeeCents":0}]'::jsonb); raise exception 'expected missing image rejection'; exception when sqlstate '23514' then null; end;
      begin perform public.marketplace_create_listing_import_batch('resale',gen_random_uuid(),'[{"line":2,"title":"Insecure image","description":"Valid","priceCents":100,"category":"Books","condition":"good","fulfillment":"DELIVERY","paymentMethod":"interac_etransfer","estimatedDeliveryFeeCents":0,"imageUrls":["http://images.example.com/product.jpg"]}]'::jsonb); raise exception 'expected insecure URL rejection'; exception when sqlstate '23514' then null; end;
      begin perform public.marketplace_create_listing_import_batch('resale',gen_random_uuid(),'[{"line":2,"title":"Too many images","description":"Valid","priceCents":100,"category":"Books","condition":"good","fulfillment":"DELIVERY","paymentMethod":"interac_etransfer","estimatedDeliveryFeeCents":0,"imageUrls":["https://images.example.com/1.jpg","https://images.example.com/2.jpg","https://images.example.com/3.jpg","https://images.example.com/4.jpg","https://images.example.com/5.jpg","https://images.example.com/6.jpg","https://images.example.com/7.jpg"]}]'::jsonb); raise exception 'expected image count rejection'; exception when sqlstate '23514' then null; end;
      reset role;
    end $$;`)
    sql(`do $$ begin
      perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false); set role authenticated;
      begin perform public.marketplace_find_shop_import_duplicates('[{"line":2,"title":"Bad","category":"Books","priceCents":1.5}]'::jsonb); raise exception 'expected numeric rejection'; exception when sqlstate '23514' then null; end;
      reset role;
    end $$;`)
    const created = sql(
      `${owner} select public.marketplace_create_listing_import_batch('resale','40000000-0000-4000-8000-000000000004',${rows}); reset role;`
    )
    const batchId = created.match(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi)?.at(-1)
    assert.ok(batchId, `expected batch id: ${created}`)
    const claimed = sql(
      `${owner} select public.marketplace_claim_listing_import_row('${batchId}',2); reset role;`
    )
    const actionId = claimed.match(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi)?.at(-1)
    assert.ok(actionId, `expected stable action id: ${claimed}`)
    const listingId = '50000000-0000-4000-8000-000000000005'
    const wrongListingId = '51000000-0000-4000-8000-000000000006'
    const wrongResaleActionId = '52000000-0000-4000-8000-000000000009'
    const idempotencyActionId = '53000000-0000-4000-8000-000000000010'
    sql(
      `insert into public.listings(id,seller_id,listing_channel,import_action_id) values ('${wrongListingId}','10000000-0000-4000-8000-000000000001','resale','${wrongResaleActionId}');`
    )
    sql(`do $$ begin
      perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false); set role authenticated;
      begin perform public.marketplace_record_listing_import_row('${batchId}',2,'${wrongListingId}',null); raise exception 'expected mismatched Listing denial'; exception when sqlstate '23514' then null; end;
      reset role;
    end $$;`)
    sql(
      `insert into public.listings(id,seller_id,listing_channel,import_action_id) values ('${listingId}','10000000-0000-4000-8000-000000000001','resale','${actionId}');`
    )
    const recorded = sql(
      `${owner} select public.marketplace_record_listing_import_row('${batchId}',2,'${listingId}',null); reset role;`
    )
    assert.match(recorded, /creating/)
    const replay = sql(
      `${owner} select public.marketplace_claim_listing_import_row('${batchId}',2); reset role;`
    )
    assert.match(replay, new RegExp(listingId))
    sql(
      `update public.listings set published_at=clock_timestamp() where id='${listingId}';`
    )
    const completed = sql(
      `${owner} select public.marketplace_complete_listing_import_row('${batchId}',2,'${listingId}'); reset role;`
    )
    assert.match(completed, /created/)
    sql(
      `do $$ begin set role authenticated; begin perform count(*) from marketplace_private.listing_import_rows; raise exception 'expected private denial'; exception when sqlstate '42501' then null; end; reset role; end $$;`
    )
    sql(
      `do $$ begin perform set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000002',false); set role authenticated; begin perform public.marketplace_claim_listing_import_row('${batchId}',2); raise exception 'expected owner denial'; exception when sqlstate '42501' then null; end; reset role; end $$;`
    )
    sql(
      `do $$ begin insert into public.listings(seller_id,import_action_id) values ('10000000-0000-4000-8000-000000000001','${idempotencyActionId}'); begin insert into public.listings(seller_id,import_action_id) values ('10000000-0000-4000-8000-000000000001','${idempotencyActionId}'); raise exception 'expected idempotency conflict'; exception when unique_violation then null; end; end $$;`
    )
    const shopRows = `'[{"line":2,"title":"Shop delivery product","description":"Valid","priceCents":100,"category":"Books","condition":"new","fulfillment":"DELIVERY","paymentMethod":"interac_etransfer","estimatedDeliveryFeeCents":0,"imageUrls":["https://images.example.com/product.jpg"]}]'::jsonb`
    const shopCreated = sql(
      `${owner} select public.marketplace_create_listing_import_batch('shop','60000000-0000-4000-8000-000000000007',${shopRows}); reset role;`
    )
    const shopBatchId = shopCreated
      .match(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi)
      ?.at(-1)
    assert.ok(shopBatchId, `expected Shop batch id: ${shopCreated}`)
    const shopClaimed = sql(
      `${owner} select public.marketplace_claim_listing_import_row('${shopBatchId}',2); reset role;`
    )
    const shopActionId = shopClaimed
      .match(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi)
      ?.at(-1)
    assert.ok(shopActionId, `expected Shop creation action id: ${shopClaimed}`)
    const wrongShopListingId = '61000000-0000-4000-8000-000000000008'
    sql(
      `insert into public.listings(id,seller_id,listing_channel) values ('${wrongShopListingId}','10000000-0000-4000-8000-000000000001','shop');`
    )
    sql(`do $$ begin
      perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false); set role authenticated;
      begin perform public.marketplace_record_listing_import_row('${shopBatchId}',2,'${wrongShopListingId}',null); raise exception 'expected Shop action mismatch denial'; exception when sqlstate '23514' then null; end;
      reset role;
    end $$;`)
    sql(
      `insert into public.listings(id,seller_id,listing_channel) values ('${shopActionId}','10000000-0000-4000-8000-000000000001','shop');`
    )
    const shopRecorded = sql(
      `${owner} select public.marketplace_record_listing_import_row('${shopBatchId}',2,'${shopActionId}',null); reset role;`
    )
    assert.match(shopRecorded, /creating/)
    const quantityRows = `'[{"line":2,"title":"Quantity product","description":"Valid","priceCents":100,"category":"Books","condition":"new","fulfillment":"DELIVERY","paymentMethod":"interac_etransfer","estimatedDeliveryFeeCents":0,"imageUrls":["https://images.example.com/product.jpg"],"quantity":5}]'::jsonb`
    const quantityBatch = sql(
      `${owner} select public.marketplace_create_shop_listing_import_batch('shop','70000000-0000-4000-8000-000000000011',${quantityRows}); reset role;`
    )
    const quantityBatchId = quantityBatch
      .match(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi)
      ?.at(-1)
    assert.ok(quantityBatchId, `expected quantity batch id: ${quantityBatch}`)
    const quantityClaim = sql(
      `${owner} select public.marketplace_claim_listing_import_row('${quantityBatchId}',2); reset role;`
    )
    const quantityActionId = quantityClaim
      .match(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi)
      ?.at(-1)
    assert.ok(quantityActionId, `expected quantity action id: ${quantityClaim}`)
    sql(`insert into public.listings(id,seller_id,listing_channel) values ('${quantityActionId}','10000000-0000-4000-8000-000000000001','shop');
      insert into marketplace_private.shop_inventory(listing_id,shop_id,owner_id,on_hand_quantity) values ('${quantityActionId}','30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001',1);`)
    sql(
      `${owner} select public.marketplace_record_listing_import_row('${quantityBatchId}',2,'${quantityActionId}',null); select public.marketplace_initialize_listing_import_inventory('${quantityBatchId}',2,'${quantityActionId}'); reset role;`
    )
    assert.equal(
      sql(
        `select on_hand_quantity from marketplace_private.shop_inventory where listing_id='${quantityActionId}';`
      ).trim(),
      '5'
    )
    assert.equal(
      sql(
        `select count(*) from marketplace_private.shop_inventory_adjustments where listing_id='${quantityActionId}' and reason='import_initialization';`
      ).trim(),
      '1'
    )
    const replayInventory = sql(
      `${owner} select public.marketplace_initialize_listing_import_inventory('${quantityBatchId}',2,'${quantityActionId}'); reset role;`
    )
    assert.match(replayInventory, /idempotent/)
    const oneQuantityRows = `'[{"line":2,"title":"One quantity product","description":"Valid","priceCents":100,"category":"Books","condition":"new","fulfillment":"DELIVERY","paymentMethod":"interac_etransfer","estimatedDeliveryFeeCents":0,"imageUrls":["https://images.example.com/product.jpg"],"quantity":1}]'::jsonb`
    const oneQuantityBatch = sql(
      `${owner} select public.marketplace_create_shop_listing_import_batch('shop','72000000-0000-4000-8000-000000000013',${oneQuantityRows}); reset role;`
    )
    const oneQuantityBatchId = oneQuantityBatch
      .match(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi)
      ?.at(-1)
    assert.ok(
      oneQuantityBatchId,
      `expected quantity-one batch id: ${oneQuantityBatch}`
    )
    const oneQuantityClaim = sql(
      `${owner} select public.marketplace_claim_listing_import_row('${oneQuantityBatchId}',2); reset role;`
    )
    const oneQuantityActionId = oneQuantityClaim
      .match(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi)
      ?.at(-1)
    assert.ok(
      oneQuantityActionId,
      `expected quantity-one action id: ${oneQuantityClaim}`
    )
    sql(`insert into public.listings(id,seller_id,listing_channel,title,category,price_cents,status) values ('${oneQuantityActionId}','10000000-0000-4000-8000-000000000001','shop','Quantity product','Books',100,'available');
      insert into marketplace_private.shop_inventory(listing_id,shop_id,owner_id,on_hand_quantity) values ('${oneQuantityActionId}','30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001',1);`)
    sql(`do $$ begin
      perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false); set role authenticated;
      begin perform public.marketplace_initialize_listing_import_inventory('${oneQuantityBatchId}',2,'${oneQuantityActionId}'); raise exception 'expected row identity denial'; exception when sqlstate '42501' then null; end;
      reset role;
    end $$;`)
    sql(
      `${owner} select public.marketplace_record_listing_import_row('${oneQuantityBatchId}',2,'${oneQuantityActionId}',null); select public.marketplace_initialize_listing_import_inventory('${oneQuantityBatchId}',2,'${oneQuantityActionId}'); reset role;`
    )
    assert.equal(
      sql(
        `select on_hand_quantity from marketplace_private.shop_inventory where listing_id='${oneQuantityActionId}';`
      ).trim(),
      '1'
    )
    assert.equal(
      sql(
        `select count(*) from marketplace_private.shop_inventory_adjustments where listing_id='${oneQuantityActionId}' and reason='import_initialization';`
      ).trim(),
      '0'
    )
    const duplicateRows = `'[{"line":2,"title":"Quantity product","category":"Books","priceCents":100}]'::jsonb`
    const ownDuplicate = sql(
      `${owner} select public.marketplace_find_shop_import_duplicates(${duplicateRows}); reset role;`
    )
    assert.match(ownDuplicate, /Similar product already exists/)
    sql(
      `insert into public.listings(id,seller_id,listing_channel,title,category,price_cents) values ('71000000-0000-4000-8000-000000000012','20000000-0000-4000-8000-000000000002','shop','Other owner product','Books',100);`
    )
    const crossOwner = sql(
      `${owner} select public.marketplace_find_shop_import_duplicates('[{"line":2,"title":"Other owner product","category":"Books","priceCents":100}]'::jsonb); reset role;`
    )
    assert.match(crossOwner, /\[\]/)
    sql(`do $$ begin
      perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false);
      perform set_config('test.verified','false',false); set role authenticated;
      begin perform public.marketplace_find_shop_import_duplicates(${duplicateRows}); raise exception 'expected unverified denial'; exception when sqlstate '42501' then null; end;
      reset role;
    end $$;`)
    sql(`do $$ begin
      perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false); set role authenticated;
      begin perform public.marketplace_create_shop_listing_import_batch('shop',gen_random_uuid(),'[{"line":2,"title":"Bad","description":"Valid","priceCents":100,"category":"Books","condition":"new","fulfillment":"DELIVERY","paymentMethod":"interac_etransfer","estimatedDeliveryFeeCents":0,"imageUrls":["https://images.example.com/a.jpg"],"quantity":0}]'::jsonb); raise exception 'expected quantity reject'; exception when sqlstate '23514' then null; end;
      reset role;
    end $$;`)
    console.log(
      'PASS isolated listing import Phase 2 PostgreSQL: owner-scoped row claim/record/complete, retry identity, publication gate, and private-table denial.'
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
