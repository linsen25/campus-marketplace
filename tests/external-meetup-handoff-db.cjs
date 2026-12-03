// Isolated native PostgreSQL contract: no linked project, credentials, or data.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')

const root = path.resolve(__dirname, '..')
const handoffMigration = fs.readFileSync(
  path.join(
    root,
    'supabase/migrations/20261128075729_external_meetup_handoff_completion.sql'
  ),
  'utf8'
)
const inventoryCompatibilityMigration = fs.readFileSync(
  path.join(
    root,
    'supabase/migrations/20261128233216_external_meetup_inventory_handoff_compatibility.sql'
  ),
  'utf8'
)
const bin = (name) =>
  path.join(
    process.env.PG_BIN || 'C:/pgsql/bin',
    name + (process.platform === 'win32' ? '.exe' : '')
  )
function run(name, args, input) {
  const result = spawnSync(bin(name), args, {
    input,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30000,
    env: Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !key.startsWith('PG'))
    ),
    ...(name === 'pg_ctl' ? { stdio: 'ignore' } : {}),
  })
  assert.equal(result.status, 0, result.stderr || result.error?.message)
  return (result.stdout || '').trim()
}

function runAsync(name, args, input) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin(name), args, {
      windowsHide: true,
      env: Object.fromEntries(
        Object.entries(process.env).filter(([key]) => !key.startsWith('PG'))
      ),
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => (stdout += chunk))
    child.stderr.on('data', (chunk) => (stderr += chunk))
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolve(stdout.trim())
      else reject(new Error(stderr || `${name} exited ${code}`))
    })
    child.stdin.end(input)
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
        {
          env: Object.fromEntries(
            Object.entries(process.env).filter(([key]) => !key.startsWith('PG'))
          ),
          windowsHide: true,
        }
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
  const port = await new Promise((resolve) => {
    const server = net.createServer()
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => resolve(address.port))
    })
  })
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'uu-external-handoff-'))
  const data = path.join(folder, 'data')
  const args = [
    '-X',
    '-v',
    'ON_ERROR_STOP=1',
    '-h',
    '127.0.0.1',
    '-p',
    String(port),
    '-U',
    'handoff_test',
    '-d',
    'postgres',
    '-At',
  ]
  let postgres
  const buyer = '11111111-1111-4111-8111-111111111111'
  const seller = '22222222-2222-4222-8222-222222222222'
  const outsider = '33333333-3333-4333-8333-333333333333'
  const cash = '44444444-4444-4444-8444-444444444444'
  const interac = '55555555-5555-4555-8555-555555555555'
  const uuPay = '66666666-6666-4666-8666-666666666666'
  const cashCode = '77777777-7777-4777-8777-777777777778'
  const interacQr = '88888888-8888-4888-8888-888888888888'
  const concurrent = '99999999-9999-4999-8999-999999999998'
  const legacy = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const preCandidate = 'abababab-abab-4bab-8bab-abababababab'
  const cancelled = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  const expired = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
  const disputed = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
  try {
    run('initdb', [
      '-D',
      data,
      '-U',
      'handoff_test',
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
    ], {
      env: Object.fromEntries(
        Object.entries(process.env).filter(([key]) => !key.startsWith('PG'))
      ),
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    await waitForPostgres(port, postgres)
    const sql = (text) => run('psql', args, text)
    sql(`
      create extension pgcrypto;
      create schema extensions;
      create function extensions.gen_random_bytes(integer) returns bytea language sql as $$select public.gen_random_bytes($1)$$;
      create function extensions.hmac(bytea,bytea,text) returns bytea language sql as $$select public.hmac($1,$2,$3)$$;
      create function extensions.pgp_sym_encrypt(text,text,text) returns bytea language sql as $$select public.pgp_sym_encrypt($1,$2,$3)$$;
      create function extensions.pgp_sym_decrypt(bytea,text) returns text language sql as $$select public.pgp_sym_decrypt($1,$2)$$;
      create function sha256(bytea) returns bytea language sql immutable as $$select public.digest($1,'sha256')$$;
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create schema marketplace_private;
      create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
      create function auth.uid() returns uuid language sql stable as $$select nullif(auth.jwt()->>'sub','')::uuid$$;
      create function marketplace_private.is_verified_user() returns boolean language sql stable as $$select auth.uid() is not null$$;
      create table public.listings(id uuid primary key,status text not null,reserved_order_id uuid);
      create table public.orders(
        id uuid primary key,listing_id uuid not null references public.listings(id),buyer_id uuid not null,seller_id uuid not null,
        conversation_id uuid,order_protocol_version int not null,terms_snapshot jsonb not null,lifecycle_status text not null,
        holds_listing boolean not null,payment_status text not null,fulfillment_status text,reservation_ended_at timestamptz,
        updated_at timestamptz,payout_status text default 'not_eligible',payment_paid_at timestamptz
      );
      create table marketplace_private.order_agreements(order_id uuid primary key,terms_digest bytea,buyer_confirmed_at timestamptz,seller_confirmed_at timestamptz,preserved_progress boolean default false);
      create table marketplace_private.external_exchanges(
        order_id uuid primary key,
        buyer_confirmed_at timestamptz,
        seller_confirmed_at timestamptz,
        disputed_at timestamptz
      );
      create table marketplace_private.handoff_key(singleton boolean primary key default true,secret bytea not null);
      insert into marketplace_private.handoff_key values(true,extensions.gen_random_bytes(32));
      create table marketplace_private.handoff_authorizations(
        order_id uuid primary key,id uuid not null unique,encrypted_credentials bytea not null,qr_digest bytea not null,code_digest bytea not null,
        created_at timestamptz not null,redeemed_at timestamptz,verified_by uuid,verification_command uuid,
        numeric_window_started_at timestamptz,numeric_failures integer not null default 0,numeric_locked_until timestamptz,
        qr_issued_at timestamptz,qr_expires_at timestamptz,qr_issue_command uuid
      );
      create table marketplace_private.handoff_qr_commands(buyer_id uuid,command uuid,order_id uuid,primary key(buyer_id,command));
      create table marketplace_private.seller_delivery_starts(order_id uuid primary key,started_at timestamptz);
      create table marketplace_private.interac_payment_confirmations(order_id uuid primary key,buyer_reported_at timestamptz,seller_received_at timestamptz);
      create table marketplace_private.order_protection(order_id uuid primary key);
      create table public.transaction_events(order_id uuid,event_type text,created_at timestamptz,actor_id uuid,transition_key text,
        unique(order_id,event_type),unique(transition_key));
      -- UU_EXTERNAL_HANDOFF_P0_P1_REGRESSION_V1
      -- Audited External aliases only. Simplified fixture, not remote function text.
      create function marketplace_private.payment_mode(t jsonb) returns text language sql stable as $$
        select case when coalesce(t->>'payment_mode',t->>'payment_method','uu_pay')
          in ('external','in_person','interac_etransfer') then 'external' else 'uu_pay' end
      $$;
      create function marketplace_private.order_agreement_ready(p uuid) returns boolean language sql stable as $$select exists(select 1 from marketplace_private.order_agreements a where a.order_id=p and a.buyer_confirmed_at is not null and a.seller_confirmed_at is not null)$$;
      create function marketplace_private.order_progression_allowed(o public.orders) returns boolean language sql stable as $$select o.lifecycle_status='open' and o.holds_listing$$;
      create function marketplace_private.assert_order_progression(o public.orders) returns void language plpgsql as $$begin if not marketplace_private.order_progression_allowed(o) then raise exception 'progression blocked' using errcode='23505'; end if; end$$;
      create function marketplace_private.notify_order_history(uuid) returns void language sql as $$select$$;
      create function marketplace_private.emit_order_domain_event(o public.orders,kind text,t timestamptz,actor uuid default null) returns void language plpgsql as $$begin insert into public.transaction_events values(o.id,kind,t,actor,kind||':'||o.id::text) on conflict(transition_key) do nothing; end$$;
      create function marketplace_private.lock_order_participant(p uuid) returns public.orders language plpgsql security definer set search_path='' as $$declare o public.orders;begin select * into o from public.orders where id=p for update; if o.id is null or auth.uid() not in(o.buyer_id,o.seller_id) then raise exception 'participant required' using errcode='42501';end if;return o;end$$;
      create function marketplace_private.begin_order_protection(o public.orders,p_source text,t timestamptz) returns void language plpgsql security definer set search_path='' as $$begin insert into marketplace_private.order_protection values(o.id) on conflict do nothing; end$$;
      -- This is the remote protect_order branch that made the original
      -- candidate migration fail: legacy External completion requires both
      -- immutable attestations, regardless of a redeemed handoff credential.
      create function marketplace_private.protect_order() returns trigger language plpgsql security definer set search_path='' as $$
      begin
        if tg_op <> 'UPDATE' then return coalesce(new,old); end if;
        if old.order_protocol_version=2
           and old.terms_snapshot->'terms'->>'fulfillment'='on_campus'
           and coalesce(old.terms_snapshot->'terms'->>'payment_mode','uu_pay') in ('external','interac_etransfer')
           and old.lifecycle_status='open' and new.lifecycle_status='completed' then
          if new.payout_status is distinct from 'not_eligible' then
            raise exception 'External payout must be not_eligible.' using errcode='23514';
          end if;
          if new.holds_listing or new.fulfillment_status <> 'fulfilled'
             or not marketplace_private.order_agreement_ready(old.id)
             or not exists (
               select 1 from marketplace_private.external_exchanges e
               join marketplace_private.order_agreements a on a.order_id=e.order_id
               where e.order_id=old.id and e.disputed_at is null
                 and a.buyer_confirmed_at is not null and a.seller_confirmed_at is not null
                 and new.reservation_ended_at=greatest(a.buyer_confirmed_at,a.seller_confirmed_at)
             ) then
            raise exception 'Both immutable external attestations required.' using errcode='23514';
          end if;
        end if;
        return new;
      end$$;
      create function marketplace_private.guard_interac_completion() returns trigger language plpgsql security definer set search_path='' as $$
      begin
        if old.lifecycle_status='open' and new.lifecycle_status='completed'
           and old.terms_snapshot->'terms'->>'payment_mode'='interac_etransfer'
           and not exists(select 1 from marketplace_private.interac_payment_confirmations p
             where p.order_id=old.id and p.buyer_reported_at is not null and p.seller_received_at is not null) then
          raise exception 'Seller receipt confirmation required before Interac completion.' using errcode='23514';
        end if;
        return new;
      end$$;
      create function marketplace_private.order_event() returns trigger language plpgsql security definer set search_path='' as $$
      begin
        if tg_op='UPDATE' and old.lifecycle_status='open' and new.lifecycle_status='completed' then
          perform marketplace_private.emit_order_domain_event(new,'order_completed',coalesce(new.reservation_ended_at,clock_timestamp()),auth.uid());
        end if;
        return new;
      end$$;
      create trigger orders_immutable before insert or update or delete on public.orders for each row execute function marketplace_private.protect_order();
      create trigger orders_interac_receipt_before_completion before update on public.orders for each row execute function marketplace_private.guard_interac_completion();
      create trigger orders_event after update on public.orders for each row execute function marketplace_private.order_event();
      -- Deployed inventory guard before the compatibility migration: paid Orders
      -- and legacy mutual External attestations can sell, QR/code redemption cannot.
      create function marketplace_private.protect_listing_inventory() returns trigger language plpgsql security definer set search_path='' as $$
      begin
        if tg_op='UPDATE' and old.status='pending' and new.status='sold' then
          if new.reserved_order_id is not null
             or not exists(
               select 1 from public.orders o
               where o.id=old.reserved_order_id and o.order_protocol_version=2
                 and o.listing_id=old.id and o.lifecycle_status='completed'
                 and not o.holds_listing
                 and ((o.payment_status='paid' and o.payout_status='eligible')
                   or (marketplace_private.payment_mode(o.terms_snapshot->'terms')='external'
                     and exists(select 1 from marketplace_private.external_exchanges e
                       where e.order_id=o.id and e.buyer_confirmed_at is not null
                         and e.seller_confirmed_at is not null and e.disputed_at is null)))
             ) then
            raise exception 'Completed protected V2 transaction required.' using errcode='42501';
          end if;
        end if;
        return coalesce(new,old);
      end$$;
      create trigger listings_inventory_guard before update or delete on public.listings
        for each row execute function marketplace_private.protect_listing_inventory();
      create function public.marketplace_order_agreement(p uuid) returns jsonb language sql stable as $$select jsonb_build_object('orderId',p,'complete',marketplace_private.order_agreement_ready(p))$$;
      create function public.marketplace_confirm_order_agreement(p_order_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$declare o public.orders;t timestamptz:=clock_timestamp();begin select * into o from public.orders where id=p_order_id for update;if o.id is null or auth.uid() not in(o.buyer_id,o.seller_id) then raise exception 'participant required' using errcode='42501';end if;if auth.uid()=o.buyer_id then update marketplace_private.order_agreements set buyer_confirmed_at=coalesce(buyer_confirmed_at,t) where order_id=o.id;else update marketplace_private.order_agreements set seller_confirmed_at=coalesce(seller_confirmed_at,t) where order_id=o.id;end if;return public.marketplace_order_agreement(o.id);end$$;
      create function public.marketplace_external_exchange(p uuid) returns jsonb language sql stable as $$select jsonb_build_object('orderId',p)$$;
      create function public.marketplace_confirm_external_exchange(p_order_id uuid,p_client_action_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$declare o public.orders;begin o:=marketplace_private.lock_order_participant(p_order_id);update public.orders set lifecycle_status='completed' where id=o.id;return public.marketplace_external_exchange(o.id);end$$;
      grant usage on schema public to authenticated;
    `)
    // This record mimics an Agreement completed before the migration exists.
    // It must be initialized lazily for its Buyer, never via a deployment scan.
    sql(`
      insert into public.listings values('${legacy}','pending','${legacy}');
      insert into public.orders(id,listing_id,buyer_id,seller_id,conversation_id,order_protocol_version,terms_snapshot,lifecycle_status,holds_listing,payment_status)
      values('${legacy}','${legacy}','${buyer}','${seller}',gen_random_uuid(),2,
      '{"terms":{"fulfillment":"on_campus","payment_mode":"external","payment_method":"in_person"}}','open',true,'pending');
      insert into marketplace_private.order_agreements(order_id,terms_digest,buyer_confirmed_at,seller_confirmed_at)
      values('${legacy}',sha256(convert_to((select terms_snapshot::text from public.orders where id='${legacy}'),'UTF8')),now(),now());
      insert into marketplace_private.external_exchanges(order_id) values('${legacy}');

      -- Reproduce the exact P0 before applying the candidate migration: a
      -- redeemed credential by itself could not pass the deployed immutable
      -- External-completion guard.
      insert into public.listings values('${preCandidate}','pending','${preCandidate}');
      insert into public.orders(id,listing_id,buyer_id,seller_id,conversation_id,order_protocol_version,terms_snapshot,lifecycle_status,holds_listing,payment_status)
      values('${preCandidate}','${preCandidate}','${buyer}','${seller}',gen_random_uuid(),2,
      '{"terms":{"fulfillment":"on_campus","payment_mode":"external","payment_method":"in_person"}}','open',true,'pending');
      insert into marketplace_private.order_agreements(order_id,terms_digest,buyer_confirmed_at,seller_confirmed_at)
      values('${preCandidate}',sha256(convert_to((select terms_snapshot::text from public.orders where id='${preCandidate}'),'UTF8')),now(),now());
      insert into marketplace_private.external_exchanges(order_id) values('${preCandidate}');
      insert into marketplace_private.handoff_authorizations(order_id,id,encrypted_credentials,qr_digest,code_digest,created_at,redeemed_at,verified_by,verification_command)
      values('${preCandidate}',gen_random_uuid(),decode('00','hex'),decode('00','hex'),decode('00','hex'),now(),now(),'${seller}',gen_random_uuid());
    `)
    assert.throws(
      () =>
        sql(
          `select set_config('request.jwt.claims','{"sub":"${seller}","role":"authenticated"}',false);` +
            `update public.orders set lifecycle_status='completed',holds_listing=false,fulfillment_status='fulfilled',reservation_ended_at=clock_timestamp() where id='${preCandidate}';`
        ),
      /Both immutable external attestations required/
    )
    sql(handoffMigration)
    sql(inventoryCompatibilityMigration)
    // UU_EXTERNAL_HANDOFF_P0_P1_REGRESSION_V1
    // Separate rollback-only transactions. No remote DB or real order involved.
    sql(`
      begin;
      do $p0$
      declare
        oid uuid := gen_random_uuid();
        lid uuid := gen_random_uuid();
        k bytea;
        verification_code text;
        was_blocked boolean := false;
      begin
        insert into public.listings values(lid,'pending',oid);
        insert into public.orders(id,listing_id,buyer_id,seller_id,conversation_id,
          order_protocol_version,terms_snapshot,lifecycle_status,holds_listing,payment_status,payout_status)
        values (oid,lid,'${buyer}','${seller}',gen_random_uuid(),2,
          jsonb_build_object('terms',jsonb_build_object('fulfillment','on_campus','payment_mode','external','payment_method','in_person')),
          'open',true,'pending','eligible');
        insert into marketplace_private.order_agreements(order_id,buyer_confirmed_at,seller_confirmed_at)
          values(oid,clock_timestamp(),clock_timestamp());
        insert into marketplace_private.external_exchanges(order_id) values(oid);
        select secret into k from marketplace_private.handoff_key where singleton;
        select (extensions.pgp_sym_decrypt(a.encrypted_credentials,encode(k,'hex'))::jsonb)->>'code'
          into verification_code from marketplace_private.handoff_authorizations a where a.order_id=oid;
        if verification_code is null then raise exception 'P0 fixture did not generate credential'; end if;
        perform set_config('request.jwt.claims',jsonb_build_object('sub','${seller}','role','authenticated')::text,true);
        begin
          perform public.marketplace_verify_handoff(oid,'code',verification_code,gen_random_uuid());
        exception when others then
          if sqlstate='23514' then was_blocked:=true; else raise; end if;
        end;
        if not was_blocked then raise exception 'P0: eligible payout incorrectly completed'; end if;
        if exists(select 1 from marketplace_private.handoff_authorizations where order_id=oid and redeemed_at is not null)
           or exists(select 1 from public.orders where id=oid and lifecycle_status='completed') then
          raise exception 'P0: rejected verification left persisted completion/redemption';
        end if;
      end
      $p0$;
      rollback;
    `)
    sql(`
      begin;
      do $p1$
      declare
        oid uuid := gen_random_uuid();
        lid uuid := gen_random_uuid();
        k bytea;
        verification_code text;
        state text;
        listing_state text;
        u public.orders;
      begin
        insert into public.listings values(lid,'pending',oid);
        insert into public.orders(id,listing_id,buyer_id,seller_id,conversation_id,
          order_protocol_version,terms_snapshot,lifecycle_status,holds_listing,payment_status)
        values (oid,lid,'${buyer}','${seller}',gen_random_uuid(),2,
          jsonb_build_object('terms',jsonb_build_object('fulfillment','on_campus','payment_mode','in_person','payment_method','in_person')),
          'open',true,'pending');
        insert into marketplace_private.order_agreements(order_id,buyer_confirmed_at,seller_confirmed_at)
          values(oid,clock_timestamp(),clock_timestamp());
        insert into marketplace_private.external_exchanges(order_id) values(oid);
        select secret into k from marketplace_private.handoff_key where singleton;
        select (extensions.pgp_sym_decrypt(a.encrypted_credentials,encode(k,'hex'))::jsonb)->>'code'
          into verification_code from marketplace_private.handoff_authorizations a where a.order_id=oid;
        if verification_code is null then raise exception 'P1: in_person credential missing'; end if;
        perform set_config('request.jwt.claims',jsonb_build_object('sub','${seller}','role','authenticated')::text,true);
        perform public.marketplace_verify_handoff(oid,'code',verification_code,gen_random_uuid());
        select lifecycle_status into state from public.orders where id=oid;
        select status into listing_state from public.listings where id=lid;
        if state <> 'completed' or listing_state <> 'sold' then
          raise exception 'P1: legacy in_person did not complete and sell listing';
        end if;
        select * into u from public.orders where id=oid;
        if u.reservation_ended_at is null or u.holds_listing then
          raise exception 'P1: legacy reservation not released';
        end if;
        -- UU Pay must not qualify as an External meetup.
        u.terms_snapshot:=jsonb_build_object('terms',jsonb_build_object('fulfillment','on_campus','payment_mode','uu_pay'));
        u.lifecycle_status:='open';
        u.holds_listing:=true;
        if marketplace_private.external_meetup_handoff_eligible(u) then
          raise exception 'P1: uu_pay misclassified as external';
        end if;
      end
      $p1$;
      rollback;
    `)
    const actor = (id) =>
      `select set_config('request.jwt.claims','{"sub":"${id}","role":"authenticated"}',false);`
    // The inventory trigger must reject every attempt to sell a reserved
    // Listing unless the completion fact is the exact Seller-redeemed
    // External/on-campus authorization. These are direct SQL attempts in the
    // isolated cluster, not calls through a UI or an RPC.
    const seedCompletedInventoryOrder = (
      id,
      terms,
      reservationEnded = 'clock_timestamp()'
    ) => `
      insert into public.listings values('${id}','pending','${id}');
      insert into public.orders(
        id,listing_id,buyer_id,seller_id,conversation_id,order_protocol_version,
        terms_snapshot,lifecycle_status,holds_listing,payment_status,
        fulfillment_status,reservation_ended_at
      ) values(
        '${id}','${id}','${buyer}','${seller}',gen_random_uuid(),2,
        '${terms}'::jsonb,'completed',false,'pending','fulfilled',${reservationEnded}
      );
      insert into marketplace_private.external_exchanges(order_id) values('${id}');
    `
    const seededAuthorization = (id, verifiedBy, redeemedAt) => `
      insert into marketplace_private.handoff_authorizations(
        order_id,id,encrypted_credentials,qr_digest,code_digest,created_at,
        redeemed_at,verified_by,verification_command
      ) values(
        '${id}',gen_random_uuid(),decode('00','hex'),decode('00','hex'),
        decode('00','hex'),clock_timestamp(),${redeemedAt},'${verifiedBy}',gen_random_uuid()
      );
    `
    const rejectInventorySale = (id, actorId = seller) =>
      assert.throws(
        () =>
          sql(
            actor(actorId) +
              `update public.listings set status='sold',reserved_order_id=null where id='${id}';`
          ),
        /Completed protected V2 transaction required/
      )
    const externalTerms =
      '{"terms":{"fulfillment":"on_campus","payment_mode":"external","payment_method":"in_person"}}'
    const uuPayTerms =
      '{"terms":{"fulfillment":"on_campus","payment_mode":"uu_pay","payment_method":"uu_pay"}}'
    const unredeemedInventory = 'f1111111-1111-4111-8111-111111111111'
    const wrongSellerInventory = 'f2222222-2222-4222-8222-222222222222'
    const timeMismatchInventory = 'f3333333-3333-4333-8333-333333333333'
    const wrongOrderInventory = 'f4444444-4444-4444-8444-444444444444'
    const wrongOrderAuthorization = 'f5555555-5555-4555-8555-555555555555'
    const nonExternalInventory = 'f6666666-6666-4666-8666-666666666666'
    sql(seedCompletedInventoryOrder(unredeemedInventory, externalTerms))
    rejectInventorySale(unredeemedInventory)
    sql(
      seedCompletedInventoryOrder(wrongSellerInventory, externalTerms) +
        seededAuthorization(wrongSellerInventory, outsider, 'clock_timestamp()')
    )
    rejectInventorySale(wrongSellerInventory)
    sql(
      seedCompletedInventoryOrder(timeMismatchInventory, externalTerms) +
        seededAuthorization(
          timeMismatchInventory,
          seller,
          "clock_timestamp()-interval '1 second'"
        )
    )
    rejectInventorySale(timeMismatchInventory)
    sql(
      seedCompletedInventoryOrder(wrongOrderInventory, externalTerms) +
        seedCompletedInventoryOrder(wrongOrderAuthorization, externalTerms) +
        seededAuthorization(
          wrongOrderAuthorization,
          seller,
          'clock_timestamp()'
        )
    )
    rejectInventorySale(wrongOrderInventory)
    sql(
      seedCompletedInventoryOrder(nonExternalInventory, uuPayTerms) +
        seededAuthorization(nonExternalInventory, seller, 'clock_timestamp()')
    )
    rejectInventorySale(nonExternalInventory)
    const seed = (
      id,
      method = 'in_person',
      mode = 'external',
      lifecycle = 'open'
    ) => `
      insert into public.listings values('${id}','pending','${id}');
      insert into public.orders(id,listing_id,buyer_id,seller_id,conversation_id,order_protocol_version,terms_snapshot,lifecycle_status,holds_listing,payment_status)
      values('${id}','${id}','${buyer}','${seller}',gen_random_uuid(),2,
      '{"terms":{"fulfillment":"on_campus","payment_mode":"${mode}","payment_method":"${method}"}}','${lifecycle}',true,'${
      mode === 'uu_pay' ? 'paid' : 'pending'
    }');
      insert into marketplace_private.order_agreements(order_id,terms_digest) values('${id}',sha256(convert_to((select terms_snapshot::text from public.orders where id='${id}'),'UTF8')));
      insert into marketplace_private.external_exchanges(order_id) select '${id}' where '${mode}' <> 'uu_pay';
    `
    sql(
      seed(cash) +
        seed(cashCode) +
        seed(interac, 'interac_etransfer') +
        seed(interacQr, 'interac_etransfer') +
        seed(concurrent) +
        seed(uuPay, 'uu_pay', 'uu_pay') +
        seed(cancelled, 'in_person', 'external', 'cancelled') +
        seed(expired, 'in_person', 'external', 'expired') +
        seed(disputed)
    )
    const legacyCredential = JSON.parse(
      sql(
        actor(buyer) +
          `select public.marketplace_handoff_credential('${legacy}');`
      )
        .split('\n')
        .at(-1)
    )
    assert.equal(legacyCredential.available, true)
    const confirmBoth = (id) =>
      sql(
        actor(buyer) +
          `select public.marketplace_confirm_order_agreement('${id}');` +
          actor(seller) +
          `select public.marketplace_confirm_order_agreement('${id}');`
      )
    confirmBoth(cash)
    assert.equal(
      sql(
        `select count(*) from marketplace_private.handoff_authorizations where order_id='${cash}';`
      ),
      '1'
    )
    assert.throws(() =>
      sql(
        actor(outsider) +
          `select public.marketplace_handoff_credential('${cash}');`
      )
    )
    const credential = JSON.parse(
      sql(
        actor(buyer) +
          `select public.marketplace_handoff_credential('${cash}');`
      )
        .split('\n')
        .at(-1)
    )
    assert.equal(credential.available, true)
    assert.match(credential.code, /^\d{6}$/)
    assert.throws(() =>
      sql(
        actor(buyer) +
          `select public.marketplace_confirm_external_exchange('${cash}',gen_random_uuid());`
      )
    )
    const qr = JSON.parse(
      sql(
        actor(buyer) +
          `select public.marketplace_generate_handoff_qr('${cash}',gen_random_uuid());`
      )
        .split('\n')
        .at(-1)
    )
    assert.match(qr.qrToken, /^[0-9a-f]{64}$/)
    sql(
      `update marketplace_private.handoff_authorizations set qr_expires_at=clock_timestamp()-interval '1 second' where order_id='${cash}';`
    )
    assert.equal(
      JSON.parse(
        sql(
          actor(seller) +
            `select public.marketplace_verify_handoff('${cash}','qr','${qr.qrToken}',gen_random_uuid());`
        )
          .split('\n')
          .at(-1)
      ).errorCode,
      'qr_expired'
    )
    const freshQr = JSON.parse(
      sql(
        actor(buyer) +
          `select public.marketplace_generate_handoff_qr('${cash}',gen_random_uuid());`
      )
        .split('\n')
        .at(-1)
    )
    const wrong = String((Number(credential.code) + 1) % 1000000).padStart(
      6,
      '0'
    )
    for (let i = 0; i < 5; i++)
      assert.equal(
        JSON.parse(
          sql(
            actor(seller) +
              `select public.marketplace_verify_handoff('${cash}','code','${wrong}',gen_random_uuid());`
          )
            .split('\n')
            .at(-1)
        ).verified,
        false
      )
    assert.equal(
      JSON.parse(
        sql(
          actor(seller) +
            `select public.marketplace_verify_handoff('${cash}','code','${credential.code}',gen_random_uuid());`
        )
          .split('\n')
          .at(-1)
      ).errorCode,
      'numeric_temporarily_locked'
    )
    const command = '77777777-7777-4777-8777-777777777777'
    const verified = JSON.parse(
      sql(
        actor(seller) +
          `select public.marketplace_verify_handoff('${cash}','qr','${freshQr.qrToken}','${command}');`
      )
        .split('\n')
        .at(-1)
    )
    assert.equal(verified.verified, true)
    assert.equal(
      JSON.parse(
        sql(
          actor(seller) +
            `select public.marketplace_verify_handoff('${cash}','qr','${freshQr.qrToken}','${command}');`
        )
          .split('\n')
          .at(-1)
      ).verified,
      true
    )
    assert.equal(
      sql(
        `select lifecycle_status||'|'||payment_status||'|'||holds_listing from public.orders where id='${cash}';`
      ),
      'completed|pending|false'
    )
    assert.equal(
      sql(
        `select status||'|'||coalesce(reserved_order_id::text,'') from public.listings where id='${cash}';`
      ),
      'sold|'
    )
    assert.equal(
      sql(
        `select count(*) from marketplace_private.order_protection where order_id='${cash}';`
      ),
      '0'
    )
    assert.equal(
      sql(
        `select count(*) from public.transaction_events where order_id='${cash}' and event_type='order_completed';`
      ),
      '1'
    )
    assert.equal(
      JSON.parse(
        sql(
          actor(buyer) +
            `select public.marketplace_handoff_credential('${cash}');`
        )
          .split('\n')
          .at(-1)
      ).available,
      false
    )

    confirmBoth(cashCode)
    const cashCodeCredential = JSON.parse(
      sql(
        actor(buyer) +
          `select public.marketplace_handoff_credential('${cashCode}');`
      )
        .split('\n')
        .at(-1)
    )
    assert.equal(
      JSON.parse(
        sql(
          actor(seller) +
            `select public.marketplace_verify_handoff('${cashCode}','code','${cashCodeCredential.code}',gen_random_uuid());`
        )
          .split('\n')
          .at(-1)
      ).verified,
      true
    )

    confirmBoth(interac)
    const interacCredential = JSON.parse(
      sql(
        actor(buyer) +
          `select public.marketplace_handoff_credential('${interac}');`
      )
        .split('\n')
        .at(-1)
    )
    assert.throws(() =>
      sql(
        actor(seller) +
          `select public.marketplace_verify_handoff('${interac}','code','${interacCredential.code}',gen_random_uuid());`
      )
    )
    sql(
      `insert into marketplace_private.interac_payment_confirmations values('${interac}',now(),now());`
    )
    assert.equal(
      JSON.parse(
        sql(
          actor(seller) +
            `select public.marketplace_verify_handoff('${interac}','code','${interacCredential.code}',gen_random_uuid());`
        )
          .split('\n')
          .at(-1)
      ).verified,
      true
    )

    confirmBoth(interacQr)
    const interacQrCredential = JSON.parse(
      sql(
        actor(buyer) +
          `select public.marketplace_handoff_credential('${interacQr}');`
      )
        .split('\n')
        .at(-1)
    )
    assert.equal(interacQrCredential.available, true)
    sql(
      `insert into marketplace_private.interac_payment_confirmations values('${interacQr}',now(),now());`
    )
    const interacQrToken = JSON.parse(
      sql(
        actor(buyer) +
          `select public.marketplace_generate_handoff_qr('${interacQr}',gen_random_uuid());`
      )
        .split('\n')
        .at(-1)
    )
    assert.equal(
      JSON.parse(
        sql(
          actor(seller) +
            `select public.marketplace_verify_handoff('${interacQr}','qr','${interacQrToken.qrToken}',gen_random_uuid());`
        )
          .split('\n')
          .at(-1)
      ).verified,
      true
    )

    confirmBoth(concurrent)
    const concurrentCredential = JSON.parse(
      sql(
        actor(buyer) +
          `select public.marketplace_handoff_credential('${concurrent}');`
      )
        .split('\n')
        .at(-1)
    )
    const concurrentCommand = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
    const concurrentSql =
      actor(seller) +
      `select public.marketplace_verify_handoff('${concurrent}','code','${concurrentCredential.code}','${concurrentCommand}');`
    const concurrentResults = await Promise.all([
      runAsync('psql', args, concurrentSql),
      runAsync('psql', args, concurrentSql),
    ])
    for (const result of concurrentResults)
      assert.equal(JSON.parse(result.split('\n').at(-1)).verified, true)
    assert.equal(
      sql(
        `select count(*) from public.transaction_events where order_id='${concurrent}' and event_type='order_completed';`
      ),
      '1'
    )

    for (const closed of [cancelled, expired]) {
      const closedCredential = JSON.parse(
        sql(
          actor(buyer) +
            `select public.marketplace_handoff_credential('${closed}');`
        )
          .split('\n')
          .at(-1)
      )
      assert.equal(closedCredential.available, false)
    }
    confirmBoth(disputed)
    sql(
      `update marketplace_private.external_exchanges set disputed_at=now() where order_id='${disputed}';`
    )
    const disputedCredential = JSON.parse(
      sql(
        actor(buyer) +
          `select public.marketplace_handoff_credential('${disputed}');`
      )
        .split('\n')
        .at(-1)
    )
    assert.equal(disputedCredential.available, false)
    const uuCode = '888888'
    const secret = sql(
      `select encode(secret,'hex') from marketplace_private.handoff_key where singleton;`
    )
    const authId = '99999999-9999-4999-8999-999999999999'
    sql(
      `insert into marketplace_private.handoff_authorizations(order_id,id,encrypted_credentials,qr_digest,code_digest,created_at) values('${uuPay}','${authId}',extensions.pgp_sym_encrypt('{"code":"${uuCode}","qrToken":"${'a'.repeat(
        64
      )}"}', '${secret}','cipher-algo=aes256,compress-algo=0'),extensions.hmac(convert_to('${authId}:qr:${'a'.repeat(
        64
      )}','UTF8'),decode('${secret}','hex'),'sha256'),extensions.hmac(convert_to('${authId}:code:${uuCode}','UTF8'),decode('${secret}','hex'),'sha256'),now());`
    )
    assert.equal(
      JSON.parse(
        sql(
          actor(seller) +
            `select public.marketplace_verify_handoff('${uuPay}','code','${uuCode}',gen_random_uuid());`
        )
          .split('\n')
          .at(-1)
      ).verified,
      true
    )
    assert.equal(
      sql(`select lifecycle_status from public.orders where id='${uuPay}';`),
      'open'
    )
    assert.equal(
      sql(
        `select count(*) from marketplace_private.order_protection where order_id='${uuPay}';`
      ),
      '1'
    )
    console.log(
      'PASS external Cash/Interac handoff credential, QR/code lock, idempotency, completion, owner isolation, and UU Pay protection separation'
    )
  } finally {
    await stopPostgres(postgres)
  }
}

main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
