// Native PostgreSQL contract for the Shop one-unit Order inventory lifecycle.
// It is isolated under tests/artifacts and never opens the linked project.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')

const root = path.resolve(__dirname, '..')
const migration = fs.readFileSync(
  path.join(
    root,
    'supabase/migrations/20261129211053_shop_inventory_order_lifecycle.sql'
  ),
  'utf8'
)
const c2 = fs.readFileSync(
  path.join(
    root,
    'supabase/migrations/20261116102654_shop_inventory_security_foundation.sql'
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
    env,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30000,
    maxBuffer: 4 * 1024 * 1024,
  })
  assert.equal(result.status, 0, result.stderr || result.error?.message)
  return result.stdout || ''
}
const uuid = (tail) =>
  `00000000-0000-4000-8000-${String(tail).padStart(12, '0')}`

async function freePort() {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}

function waitForPostgres(port, child) {
  return new Promise((resolve, reject) => {
    let settled = false
    let stderr = ''
    const finish = (error) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      child.off('error', onError)
      child.off('exit', onExit)
      error ? reject(error) : resolve()
    }
    const tryConnect = () => {
      const ready = spawnSync(
        bin('pg_isready'),
        ['-h', '127.0.0.1', '-p', String(port), '-d', 'postgres'],
        { env, windowsHide: true }
      )
      if (ready.status === 0) return finish()
      if (!settled) setTimeout(tryConnect, 50)
    }
    const onError = (error) => finish(error)
    const onExit = (code) =>
      finish(new Error(`postgres exited during startup (${code}): ${stderr}`))
    const timeout = setTimeout(
      () => finish(new Error(`postgres did not start: ${stderr}`)),
      10000
    )
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString()
    })
    child.once('error', onError)
    child.once('exit', onExit)
    tryConnect()
  })
}

async function stopPostgres(child) {
  if (!child || child.exitCode !== null) return
  await new Promise((resolve) => {
    const timeout = setTimeout(resolve, 5000)
    child.once('exit', () => {
      clearTimeout(timeout)
      resolve()
    })
    child.kill()
  })
}

async function main() {
  const port = await freePort()
  // The isolated cluster is runtime data, not a repository artifact. Keeping it
  // under the OS temp root also avoids Windows EPERM failures in read-only or
  // synchronized worktrees.
  const folder = fs.mkdtempSync(
    path.join(os.tmpdir(), 'uu-shop-inventory-order-lifecycle-')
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
    'inventory_lifecycle',
    '-d',
    'postgres',
  ]
  let postgres
  try {
    run('initdb', [
      '-D',
      data,
      '-U',
      'inventory_lifecycle',
      '--auth=trust',
      '--no-locale',
      '--encoding=UTF8',
    ])
    postgres = spawn(bin('postgres'), [
      '-D',
      data,
      '-h',
      '127.0.0.1',
      '-p',
      String(port),
    ], { env, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
    await waitForPostgres(port, postgres)
    const sql = (source) => run('psql', args, source)
    const seller = uuid(1)
    const buyerA = uuid(2)
    const buyerB = uuid(3)
    const buyerC = uuid(4)
    const shop = uuid(5)
    const listing = uuid(6)
    const cancelListing = uuid(7)
    const expiredListing = uuid(8)
    const raceListing = uuid(9)

    sql(`
      create schema auth; create schema marketplace_private; create schema extensions;
      create extension pgcrypto;
      create role anon noinherit; create role authenticated noinherit; create role service_role bypassrls;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
      $$;
      create function auth.jwt() returns jsonb language sql stable as $$select '{}'::jsonb$$;
      create function marketplace_private.is_verified_user() returns boolean language sql stable as $$select auth.uid() is not null$$;
      create function marketplace_private.is_shop_operator(uuid) returns boolean language sql stable as $$select true$$;
      create function marketplace_private.payment_mode(jsonb) returns text language sql stable as $$select 'external'$$;
      create function extensions.hmac(bytea,bytea,text) returns bytea language sql as $$select public.hmac($1,$2,$3)$$;

      create table public.profiles(id uuid primary key);
      create table public.shops(id uuid primary key, owner_id uuid not null unique references public.profiles(id));
      create table public.listings(
        id uuid primary key,
        seller_id uuid not null references public.profiles(id),
        listing_channel text not null check(listing_channel in ('resale','shop')),
        status text not null check(status in ('available','pending','reserved','sold')),
        reserved_order_id uuid,
        updated_at timestamptz default clock_timestamp(),
        search_text text
      );
      create table public.orders(
        id uuid primary key,
        listing_id uuid not null references public.listings(id),
        buyer_id uuid not null references public.profiles(id),
        seller_id uuid not null references public.profiles(id),
        order_protocol_version integer not null,
        listing_snapshot jsonb not null default '{}'::jsonb,
        terms_snapshot jsonb not null default '{"terms":{}}'::jsonb,
        lifecycle_status text not null default 'open',
        holds_listing boolean not null default true,
        payment_status text not null default 'pending',
        payout_status text not null default 'not_eligible',
        fulfillment_status text,
        reservation_ended_at timestamptz,
        updated_at timestamptz default clock_timestamp(),
        conversation_id uuid,
        request_id uuid
      );
      create table marketplace_private.order_protection(
        order_id uuid primary key, completed_at timestamptz, buyer_confirmed_at timestamptz,
        release_eligible_at timestamptz
      );
      create table marketplace_private.protection_cases(order_id uuid primary key);
      create table marketplace_private.order_refund_operations(order_id uuid,state text);
      create table marketplace_private.external_exchanges(
        order_id uuid primary key,buyer_confirmed_at timestamptz,seller_confirmed_at timestamptz,disputed_at timestamptz
      );
      create table marketplace_private.interac_payment_confirmations(order_id uuid primary key,buyer_reported_at timestamptz,seller_received_at timestamptz);
      create table marketplace_private.handoff_authorizations(
        order_id uuid primary key,id uuid default gen_random_uuid(),encrypted_credentials bytea,qr_digest bytea,code_digest bytea,
        redeemed_at timestamptz,verified_by uuid,verification_command uuid,numeric_locked_until timestamptz,
        numeric_window_started_at timestamptz,numeric_failures integer default 0
      );
      create table marketplace_private.handoff_key(singleton boolean primary key default true,secret bytea not null);
      insert into marketplace_private.handoff_key values(true,gen_random_bytes(32));
      create table marketplace_private.seller_delivery_starts(order_id uuid primary key);
      create table marketplace_private.order_protection_cases(order_id uuid primary key);
      create table marketplace_private.shop_transaction_admission(singleton boolean primary key default true,enabled boolean not null);
      insert into marketplace_private.shop_transaction_admission values(true,false);
      create function marketplace_private.external_meetup_handoff_eligible(public.orders) returns boolean language sql stable as $$select false$$;
      create function marketplace_private.order_agreement_ready(uuid) returns boolean language sql stable as $$select true$$;
      create function marketplace_private.assert_order_progression(public.orders) returns void language sql stable as $$select$$;
      create function marketplace_private.handoff_authorization_eligible(public.orders) returns boolean language sql stable as $$select true$$;
      create function marketplace_private.lock_order_participant(uuid) returns public.orders language plpgsql as $$declare o public.orders;begin select * into o from public.orders where id=$1 for update;return o;end$$;
      create function marketplace_private.settle_order_meetup(uuid) returns void language sql as $$select$$;
      create function marketplace_private.record_order_flow_command(public.orders,text,uuid,text) returns void language sql as $$select$$;
      create function marketplace_private.emit_order_domain_event(public.orders,text,timestamptz,uuid default null) returns void language sql as $$select$$;
      create function marketplace_private.begin_order_protection(public.orders,text,timestamptz) returns void language sql as $$select$$;
      create function public.marketplace_external_exchange(uuid) returns jsonb language sql as $$select '{}'::jsonb$$;
      insert into public.profiles values('${seller}'),('${buyerA}'),('${buyerB}'),('${buyerC}');
      insert into public.shops values('${shop}','${seller}');
      insert into public.listings(id,seller_id,listing_channel,status) values
        ('${listing}','${seller}','shop','available'),
        ('${cancelListing}','${seller}','shop','available'),
        ('${expiredListing}','${seller}','shop','available'),
        ('${raceListing}','${seller}','shop','available');
    `)
    sql(c2)
    // C2 backfills each available Shop listing with one unit. Give the first
    // listing three units to exercise partial sell-through and final sell-out.
    sql(`
      update marketplace_private.shop_inventory set on_hand_quantity=3 where listing_id='${listing}';
      create function public.test_assert(ok boolean,label text) returns void language plpgsql as $$begin if ok is distinct from true then raise exception '%',label;end if;end$$;
    `)
    sql(migration)

    const createOrder = (id, listingId, buyer) => `
      insert into public.orders(id,listing_id,buyer_id,seller_id,order_protocol_version,listing_snapshot,terms_snapshot,lifecycle_status,holds_listing)
      values('${id}','${listingId}','${buyer}','${seller}',2,'{"listingChannel":"shop"}'::jsonb,'{"terms":{"payment_mode":"external"}}'::jsonb,'open',true);
      update public.listings set status='pending',reserved_order_id='${id}' where id='${listingId}';
    `
    const orderA = uuid(100)
    const orderB = uuid(101)
    const orderC = uuid(102)
    sql(createOrder(orderA, listing, buyerA))
    sql(
      `select public.test_assert((select on_hand_quantity=3 and reserved_quantity=1 and available_quantity=2 from marketplace_private.shop_inventory where listing_id='${listing}'),'first reserve');`
    )
    sql(
      `update public.orders set lifecycle_status='completed',holds_listing=false,reservation_ended_at=clock_timestamp() where id='${orderA}';`
    )
    sql(`select public.test_assert((select on_hand_quantity=2 and reserved_quantity=0 and available_quantity=2 from marketplace_private.shop_inventory where listing_id='${listing}'),'first completion decrements once');
      select public.test_assert((select status='available' and reserved_order_id is null from public.listings where id='${listing}'),'remaining inventory returns Listing to available');`)
    sql(`update public.orders set lifecycle_status='completed' where id='${orderA}';
      select public.test_assert((select on_hand_quantity=2 and reserved_quantity=0 from marketplace_private.shop_inventory where listing_id='${listing}'),'repeat completion is idempotent');`)
    sql(createOrder(orderB, listing, buyerB))
    sql(
      `update public.orders set lifecycle_status='completed',holds_listing=false,reservation_ended_at=clock_timestamp() where id='${orderB}';`
    )
    sql(createOrder(orderC, listing, buyerC))
    sql(`update public.orders set lifecycle_status='completed',holds_listing=false,reservation_ended_at=clock_timestamp() where id='${orderC}';
      select public.test_assert((select on_hand_quantity=0 and reserved_quantity=0 and available_quantity=0 from marketplace_private.shop_inventory where listing_id='${listing}'),'last unit reaches zero');
      select public.test_assert((select status='sold' and reserved_order_id is null from public.listings where id='${listing}'),'last unit marks Listing sold');
      select public.test_assert((select count(*)=3 from marketplace_private.shop_inventory_adjustments where listing_id='${listing}' and reason='order_completion'),'completion audit is exactly once per Order');`)

    const cancelled = uuid(200)
    const expired = uuid(201)
    sql(createOrder(cancelled, cancelListing, buyerA))
    sql(`update public.orders set lifecycle_status='cancelled',holds_listing=false,reservation_ended_at=clock_timestamp() where id='${cancelled}';
      select public.test_assert((select on_hand_quantity=1 and reserved_quantity=0 and available_quantity=1 from marketplace_private.shop_inventory where listing_id='${cancelListing}'),'cancel releases stock');
      select public.test_assert((select status='available' and reserved_order_id is null from public.listings where id='${cancelListing}'),'cancel restores Market availability');`)
    sql(createOrder(expired, expiredListing, buyerB))
    sql(`update public.orders set lifecycle_status='expired',holds_listing=false,reservation_ended_at=clock_timestamp() where id='${expired}';
      select public.test_assert((select on_hand_quantity=1 and reserved_quantity=0 from marketplace_private.shop_inventory where listing_id='${expiredListing}'),'expiry releases stock');`)

    // Fixture-only preparation for a two-session final-unit race.  Real Order
    // insertion runs the trigger; disabling it here merely creates two
    // already-authorized rows so the private locking helper can race directly.
    const raceA = uuid(300)
    const raceB = uuid(301)
    sql(`alter table public.orders disable trigger b15_reserve_shop_inventory;
      ${createOrder(raceA, raceListing, buyerA)}
      update public.listings set status='available',reserved_order_id=null where id='${raceListing}';
      ${createOrder(raceB, raceListing, buyerB)}
      update public.listings set status='available',reserved_order_id=null where id='${raceListing}';
      alter table public.orders enable trigger b15_reserve_shop_inventory;`)
    const concurrent = (orderId) =>
      new Promise((resolve) => {
        const child = spawn(bin('psql'), args, { env, windowsHide: true })
        let stderr = ''
        child.stderr.on('data', (chunk) => (stderr += chunk))
        child.on('close', (code) => resolve({ code, stderr }))
        child.stdin.end(
          `select marketplace_private.reserve_shop_inventory_for_order('${orderId}');`
        )
      })
    const [raceOne, raceTwo] = await Promise.all([
      concurrent(raceA),
      concurrent(raceB),
    ])
    assert.equal(
      [raceOne.code, raceTwo.code].filter((code) => code === 0).length,
      1,
      'only one final-unit reserve may commit'
    )
    assert.equal(
      [raceOne.code, raceTwo.code].filter((code) => code !== 0).length,
      1,
      'the competing final-unit reserve must fail'
    )
    sql(
      `select public.test_assert((select on_hand_quantity=1 and reserved_quantity=1 and available_quantity=0 from marketplace_private.shop_inventory where listing_id='${raceListing}'),'concurrent reserve does not oversell');`
    )
    assert.match(`${raceOne.stderr}${raceTwo.stderr}`, /out of stock/i)

    sql(`
      select public.test_assert((select enabled from marketplace_private.shop_transaction_admission where singleton),'Shop transaction admission enabled by deployment boundary');
      select public.test_assert(not has_table_privilege('authenticated','marketplace_private.shop_inventory_order_reservations','select'),'reservation table remains private');
    `)
    console.log(
      'PASS isolated Shop inventory Order lifecycle: one-unit reserve, partial/final completion, idempotency, cancellation/expiry release, audit, private access, and concurrent final-unit safety'
    )
  } finally {
    await stopPostgres(postgres)
    fs.rmSync(folder, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(error.stack || error.message)
  process.exitCode = 1
})
