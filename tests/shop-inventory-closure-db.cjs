// Real loopback PostgreSQL contract for inventory closure. Selected production functions with fixture dependencies; not a full hosted schema replay.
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
  path.join(process.env.PG_BIN || 'C:/pgsql/bin', name + (process.platform === 'win32' ? '.exe' : ''))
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
  assert.ok(process.argv.length === 3 && fs.existsSync(process.argv[2]), 'candidate SQL file required')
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
    const legacyListing = uuid(10), manualListing = uuid(11), archivedListing = uuid(12), moderatedListing = uuid(13)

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
        status text not null check(status in ('available','pending','reserved','sold','moderated')),
        published_at timestamptz default clock_timestamp(), archived_at timestamptz, expected_image_count integer default 1,
        title text default 'Fixture', description text default 'Fixture', price_cents integer default 100, currency text default 'CAD',
        category text, subcategory text, condition text, pickup_area text, preferred_payment_mode text, preferred_fulfillment text, preferred_delivery_method text,
        preferred_destination_ref uuid, preferred_delivery_area jsonb, meeting_area text, meeting_location text, meeting_location_provider text, meeting_place_id text, meeting_location_detail text, estimated_delivery_fee_cents integer,
        reserved_order_id uuid,
        updated_at timestamptz default clock_timestamp(),
        search_text text
      );
      create table public.orders(
        id uuid primary key,
        listing_id uuid not null references public.listings(id),
        listing_origin_id uuid,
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
        ('${raceListing}','${seller}','shop','available'),
        ('${legacyListing}','${seller}','shop','available'),
        ('${manualListing}','${seller}','shop','available'),
        ('${archivedListing}','${seller}','shop','available'),
        ('${moderatedListing}','${seller}','shop','available');
    `)
    sql(c2)
    // C2 backfills each available Shop listing with one unit.
    sql(`
      create function public.test_assert(ok boolean,label text) returns void language plpgsql as $$begin if ok is distinct from true then raise exception '%',label;end if;end$$;
    `)
    sql(migration)

    // Install the exact current protection functions from the reviewed historical migrations.
    // Surrounding report, membership and Auth rows below are isolated fixtures, not a full Supabase replay.
    const migrationText = (name) => fs.readFileSync(path.join(root, 'supabase/migrations', name), 'utf8')
    const extract = (file, name) => {
      const source = migrationText(file)
      const header = new RegExp('create(?: or replace)? function (?:public|marketplace_private)\\.' + name + '\\([^;]*?\\bas (\\$\\w*\\$)', 'gi')
      const found = [...source.matchAll(header)]
      assert.equal(found.length, 1, name)
      const m = found[0], end = source.indexOf(m[1] + ';', m.index + m[0].length)
      assert.ok(end > m.index, name)
      return source.slice(m.index, end + m[1].length + 1)
    }
    const adminListing = '20261203020000_admin_listing_moderation.sql'
    const adminSubject = '20261203030000_admin_shop_user_moderation.sql'
    const archive = '20261116213724_shop_listing_archive_lifecycle.sql'
    const shopAuthority = '202610260003_free_beta_shop_authority.sql'
    const inventoryGuard = '20261128233216_external_meetup_inventory_handoff_compatibility.sql'
    const admission = '20261130022359_fix_shop_verified_transaction_admission.sql'
    const admissionBody = migrationText(admission).match(/new_body text := \$uu_body\$([\s\S]*?)\$uu_body\$;/)[1]
    sql(`
      create table marketplace_private.admin_listing_moderation_actions(action_id uuid primary key, listing_id uuid, actor_id uuid, previous_status text, next_status text);
      create table marketplace_private.admin_members(user_id uuid primary key, role text);
      create table marketplace_private.admin_shop_moderation_states(shop_id uuid primary key, owner_id uuid, state text);
      create table marketplace_private.admin_transaction_restriction_states(user_id uuid primary key, state text);
      create table marketplace_private.shop_memberships(owner_id uuid primary key);
      insert into marketplace_private.shop_memberships values('${seller}');
      create function marketplace_private.is_shop_approved(uuid) returns boolean language sql stable as $$select $1='${seller}'::uuid$$;
      create function marketplace_private.shop_entitlements(uuid,timestamptz) returns jsonb language sql stable as $$select jsonb_build_object('canOperateShop',$1='${seller}'::uuid)$$;
      create function marketplace_private.assert_listing_images_complete(public.listings) returns void language sql as $$select$$;
      grant usage on schema auth to authenticated;
      grant select,update(status) on public.listings to authenticated;
      insert into marketplace_private.admin_members values('${buyerC}','administrator');
      ${extract(adminSubject,'admin_shop_paused')}
      ${extract(adminSubject,'admin_transaction_restricted')}
      ${extract(adminSubject,'is_shop_operator')}
      ${extract(adminSubject,'guard_admin_restricted_listing')}
      ${extract(adminSubject,'guard_admin_restricted_transaction')}
      ${extract(adminListing,'protect_listing_publication')}
      ${extract(shopAuthority,'guard_shop_product')}
      ${extract(inventoryGuard,'protect_listing_inventory')}
      ${extract(archive,'guard_shop_listing_archive')}
      ${extract(archive,'marketplace_archive_shop_listing')}
      create function marketplace_private.guard_new_shop_transaction() returns trigger language plpgsql security definer set search_path='' as $actual$${admissionBody}$actual$;
      create trigger aaa_admin_restricted_listing before insert or update on public.listings for each row execute function marketplace_private.guard_admin_restricted_listing();
      create trigger aaa_admin_restricted_order before insert on public.orders for each row execute function marketplace_private.guard_admin_restricted_transaction();
      create trigger b14_new_shop_order_guard before insert on public.orders for each row execute function marketplace_private.guard_new_shop_transaction();
      create trigger listings_publication_boundary before insert or update on public.listings for each row execute function marketplace_private.protect_listing_publication();
      create trigger listings_inventory_guard before delete or update on public.listings for each row execute function marketplace_private.protect_listing_inventory();
      create trigger listings_shop_product_guard before insert or update on public.listings for each row execute function marketplace_private.guard_shop_product();
      create trigger listings_shop_archive_guard before update on public.listings for each row execute function marketplace_private.guard_shop_listing_archive();
      revoke all on function public.marketplace_archive_shop_listing(uuid) from public,anon,authenticated,service_role;
      grant execute on function public.marketplace_archive_shop_listing(uuid) to authenticated;
    `)
    const tx = (actor, body, role = 'authenticated') => `begin; set local role ${role}; select set_config('request.jwt.claim.sub','${actor}',true); ${body}; commit;`
    const command = (id, delta, revision) => JSON.stringify({actionId:id,delta,expectedRevision:revision})
    const adjust = (id, key, delta, revision) => `public.marketplace_shop_inventory('${id}','${command(key,delta,revision)}'::jsonb)`
    const getRevision = id => Number(sql(`select revision from marketplace_private.shop_inventory where listing_id='${id}';`).trim())
    const expect = (state, source) => {
      const result = spawnSync(bin('psql'), args, {input:'\\set VERBOSITY verbose\n'+source, env, encoding:'utf8', windowsHide:true, timeout:30000})
      assert.notEqual(result.status,0,'expected SQLSTATE '+state)
      assert.match(result.stderr||'',new RegExp(state),result.stderr)
    }
    const createOrder = (id, listingId, buyer) => `begin;
      select set_config('request.jwt.claim.sub','${buyer}',true);
      insert into public.orders(id,listing_id,listing_origin_id,buyer_id,seller_id,order_protocol_version,listing_snapshot,terms_snapshot,lifecycle_status,holds_listing)
      values('${id}','${listingId}','${listingId}','${buyer}','${seller}',2,'{"listingChannel":"shop"}'::jsonb,'{"terms":{"payment_mode":"external"}}'::jsonb,'open',true);
      update public.listings set status='pending',reserved_order_id='${id}' where id='${listingId}'; commit;`
    const complete = id => `update public.orders set lifecycle_status='completed',holds_listing=false,payment_status='paid',payout_status='eligible',reservation_ended_at=clock_timestamp() where id='${id}';`
    const state = (id, onhand, reserved, status) => sql(`select public.test_assert((select i.on_hand_quantity=${onhand} and i.reserved_quantity=${reserved} and i.available_quantity=${onhand-reserved} and l.status='${status}' from marketplace_private.shop_inventory i join public.listings l on l.id=i.listing_id where i.listing_id='${id}'),'inventory state ${id}');`)
    const legacyOrder = uuid(100), legacyKey = uuid(101)
    // Establish old data via the actual old functions before applying the candidate.
    sql(createOrder(legacyOrder, legacyListing, buyerA)); sql(complete(legacyOrder)); state(legacyListing,0,0,'sold')
    sql(tx(seller,`select ${adjust(manualListing,legacyKey,1,getRevision(manualListing))}`)); state(manualListing,2,0,'available')
    sql(tx(seller,`update public.listings set status='sold' where id='${manualListing}'`))
    sql(tx(seller,`select public.marketplace_archive_shop_listing('${archivedListing}')`))
    const moderationAction=uuid(110)
    // Test the exact publication guard with a matching private admin action; the full Report RPC is outside this fixture.
    sql(`begin; select set_config('request.jwt.claim.sub','${buyerC}',true); insert into marketplace_private.admin_listing_moderation_actions values('${moderationAction}','${moderatedListing}','${buyerC}','available','moderated'); select set_config('marketplace_private.admin_listing_moderation_action','${moderationAction}',true); update public.listings set status='moderated' where id='${moderatedListing}'; commit;`)
    sql(fs.readFileSync(path.resolve(process.argv[2]),'utf8'))
    console.log('PASS actual candidate migration on isolated current-function fixture, historical natural sell-out backfill and immutable legacy ledger')
    sql(`select public.test_assert((select natural_sold_out_order_id='${legacyOrder}' from marketplace_private.shop_inventory where listing_id='${legacyListing}'),'proved historical sell-out'); select public.test_assert((select natural_sold_out_order_id is null from marketplace_private.shop_inventory where listing_id='${manualListing}'),'manual sold is not inferred');`)
    expect('23505',tx(seller,`select ${adjust(manualListing,legacyKey,1,1)}`))
    // Forged direct status edit must fail even with a client-selected configuration marker.
    expect('23514',tx(seller,`select set_config('marketplace_private.shop_inventory_restock','yes',true); update public.listings set status='available' where id='${legacyListing}'`))
    const legacyRevision=getRevision(legacyListing), restockKey=uuid(120)
    expect('23505',tx(seller,`select ${adjust(legacyListing,legacyOrder,1,legacyRevision)}`))
    const first=sql(tx(seller,`select ${adjust(legacyListing,restockKey,1,legacyRevision)}`)); assert.match(first,/"listingStatus": "available"/)
    state(legacyListing,1,0,'available')
    const replay=sql(tx(seller,`select ${adjust(legacyListing,restockKey,1,legacyRevision)}`)); assert.match(replay,/"idempotent": true/)
    expect('23505',tx(seller,`select ${adjust(legacyListing,restockKey,2,legacyRevision)}`))
    expect('23505',tx(seller,`select ${adjust(legacyListing,restockKey,1,legacyRevision+1)}`))
    sql(`select public.test_assert((select count(*)=1 from marketplace_private.shop_inventory_adjustments where inventory_listing_id='${legacyListing}' and action_id='${restockKey}' and expected_revision=${legacyRevision} and delta=1),'one bound ledger');`)
    console.log('PASS exact replay, delta/revision/order-completion key conflicts, historical unknown replay fails closed, direct reopen denied')
    const newOrder=uuid(121)
    sql(createOrder(newOrder,legacyListing,buyerB)); state(legacyListing,1,1,'pending'); sql(complete(newOrder)); state(legacyListing,0,0,'sold')
    sql(complete(newOrder)); state(legacyListing,0,0,'sold')
    sql(`select public.test_assert((select natural_sold_out_order_id='${newOrder}' from marketplace_private.shop_inventory where listing_id='${legacyListing}'),'new completion provenance');`)
    const newRev=getRevision(legacyListing)
    sql(`insert into marketplace_private.admin_transaction_restriction_states values('${seller}','restricted');`)
    expect('42501',tx(seller,`select ${adjust(legacyListing,uuid(122),1,newRev)}`)); state(legacyListing,0,0,'sold'); assert.equal(getRevision(legacyListing),newRev)
    sql(`update marketplace_private.admin_transaction_restriction_states set state='active' where user_id='${seller}'; insert into marketplace_private.admin_shop_moderation_states values('${shop}','${seller}','paused');`)
    expect('42501',tx(seller,`select ${adjust(legacyListing,uuid(123),1,newRev)}`)); state(legacyListing,0,0,'sold')
    sql(`update marketplace_private.admin_shop_moderation_states set state='active' where shop_id='${shop}';`)
    sql(tx(seller,`select ${adjust(legacyListing,uuid(124),1,newRev)}`)); state(legacyListing,1,0,'available')
    sql(tx(seller,`select ${adjust(manualListing,uuid(125),1,getRevision(manualListing))}`)); state(manualListing,3,0,'sold')
    expect('23514',tx(seller,`update public.listings set status='available' where id='${manualListing}'`))
    expect('42501',tx(seller,`select ${adjust(archivedListing,uuid(126),1,getRevision(archivedListing))}`)); state(archivedListing,1,0,'available')
    expect('42501',tx(seller,`select ${adjust(moderatedListing,uuid(127),1,getRevision(moderatedListing))}`)); state(moderatedListing,1,0,'moderated')
    // Admin restore still requires its exact audit command and may then use the normal stock RPC.
    const restoreAction=uuid(128)
    expect('42501',tx(seller,`update public.listings set status='available' where id='${moderatedListing}'`))
    sql(`begin; select set_config('request.jwt.claim.sub','${buyerC}',true); insert into marketplace_private.admin_listing_moderation_actions values('${restoreAction}','${moderatedListing}','${buyerC}','moderated','available'); select set_config('marketplace_private.admin_listing_moderation_action','${restoreAction}',true); update public.listings set status='available' where id='${moderatedListing}'; commit;`)
    sql(tx(seller,`select ${adjust(moderatedListing,uuid(129),1,getRevision(moderatedListing))}`)); state(moderatedListing,2,0,'available')
    console.log('PASS real completion provenance, restock and actual new-order admission, restricted/paused/archived/moderated/manual boundaries, audited moderation restore guard')
    const cancellation=uuid(200), expiry=uuid(201)
    sql(createOrder(cancellation,cancelListing,buyerA)); state(cancelListing,1,1,'pending')
    sql(tx(seller,`select ${adjust(cancelListing,uuid(202),1,getRevision(cancelListing))}`)); state(cancelListing,2,1,'pending')
    expect('23514',tx(seller,`select ${adjust(cancelListing,uuid(203),-2,getRevision(cancelListing))}`))
    sql(`update public.orders set lifecycle_status='cancelled',holds_listing=false where id='${cancellation}';`); state(cancelListing,2,0,'available')
    sql(`update public.orders set lifecycle_status='cancelled' where id='${cancellation}';`); state(cancelListing,2,0,'available')
    sql(createOrder(expiry,expiredListing,buyerB)); sql(`update public.orders set lifecycle_status='expired',holds_listing=false where id='${expiry}';`); state(expiredListing,1,0,'available')
    const concurrent = source => new Promise((resolve,reject) => {
      const child=spawn(bin('psql'),args,{env,windowsHide:true}); let stderr=''
      const timeout=setTimeout(()=>{child.kill();reject(Error('isolated concurrent psql timeout'))},30000)
      child.stderr.on('data',c=>stderr+=c); child.on('error',err=>{clearTimeout(timeout);reject(err)});child.on('close',code=>{clearTimeout(timeout);resolve({code,stderr})})
      child.stdin.end('\\set VERBOSITY verbose\n'+source)
    })
    let revision=getRevision(raceListing)
    const race = await Promise.all([concurrent(tx(seller,`select ${adjust(raceListing,uuid(300),1,revision)}`)),concurrent(tx(seller,`select ${adjust(raceListing,uuid(301),1,revision)}`))])
    assert.equal(race.filter(x=>x.code===0).length,1); assert.match(race.map(x=>x.stderr).join('\n'),/40001/); state(raceListing,2,0,'available')
    revision=getRevision(expiredListing)
    const mixed=await Promise.all([concurrent(createOrder(uuid(302),expiredListing,buyerA)),concurrent(tx(seller,`select ${adjust(expiredListing,uuid(303),-1,revision)}`))])
    assert.equal(mixed.filter(x=>x.code===0).length,1); assert.match(mixed.map(x=>x.stderr).join('\n'),/40001|23514/)
    sql(`select public.test_assert((select on_hand_quantity>=reserved_quantity and reserved_quantity>=0 from marketplace_private.shop_inventory where listing_id='${expiredListing}'),'reserve-adjust floor');`)
    expect('42501',tx(buyerA,`select public.marketplace_shop_inventory('${legacyListing}')`)); expect('42501',tx('',`select public.marketplace_shop_inventory('${legacyListing}')`,'anon'))
    expect('42501',tx(seller,'select * from marketplace_private.shop_inventory'))
    expect('42501',`update marketplace_private.shop_inventory_adjustments set delta=delta where action_id='${restockKey}';`)
    sql(`select public.test_assert(has_function_privilege('authenticated','public.marketplace_shop_inventory(uuid,jsonb)','execute') and not has_function_privilege('anon','public.marketplace_shop_inventory(uuid,jsonb)','execute'),'RPC ACL');`)
    console.log('PASS pending quantity, reserve floor, cancellation/expiry/repeat, concurrent adjustment and reserve-vs-adjust, owner/anon ACL and immutable ledger')
    console.log('SCOPE: real PostgreSQL current-function fixture; not full Supabase migration replay, real payment or browser acceptance.')
  } finally {
    if (postgres) {
      // Stop only this disposable data directory. Never use a named/linked DB.
      spawnSync(bin('pg_ctl'), ['-D', data, '-m', 'fast', '-w', 'stop'], {env,windowsHide:true,timeout:20000})
      await stopPostgres(postgres)
    }
    fs.rmSync(folder, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 })
  }
}
main().catch((error) => {console.error(error.stack || error.message);process.exitCode=1})
