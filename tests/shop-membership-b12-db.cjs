// Isolated native PostgreSQL, loopback only, no env files/Supabase CLI.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const net = require('node:net')
const assert = require('node:assert/strict')
const { spawn, spawnSync } = require('node:child_process')
const env = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => !k.startsWith('PG'))
)
const bin = (name) =>
  path.join(
    process.env.PG_BIN || 'C:/pgsql/bin',
    name + (process.platform === 'win32' ? '.exe' : '')
  )
function run(name, args, input) {
  const r = spawnSync(bin(name), args, {
    input,
    env,
    windowsHide: true,
    encoding: 'utf8',
    timeout: 30000,
    maxBuffer: 4 * 1024 * 1024,
  })
  assert.equal(r.status, 0, `${name}: ${r.stderr || r.error?.message}`)
  return r.stdout
}
function startNativePostgres(data, port) {
  const child = spawn(
    bin('postgres'),
    ['-D', data, '-h', '127.0.0.1', '-p', String(port)],
    { env, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] }
  )
  let stderr = ''
  child.stderr.on('data', (chunk) => (stderr += chunk))
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + 30000
    const check = () => {
      const probe = spawnSync(
        bin('psql'),
        ['-X', '-At', '-h', '127.0.0.1', '-p', String(port), '-U', 'offers_test', '-d', 'postgres', '-c', 'select 1'],
        { env, windowsHide: true, encoding: 'utf8' }
      )
      if (probe.status === 0) return resolve(child)
      if (child.exitCode !== null || Date.now() >= deadline)
        return reject(Error(stderr || probe.stderr || 'postgres did not start'))
      setTimeout(check, 50)
    }
    check()
  })
}
async function main() {
  const port = await new Promise((resolve) => {
    const s = net.createServer()
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port
      s.close(() => resolve(p))
    })
  })
  // Workspace artifacts can be held by an IDE or antivirus process on Windows.
  // Keep this native PostgreSQL cluster isolated from both the project and any
  // existing test evidence; the harness does not need a repository-local path.
  const folder = fs.mkdtempSync(
    path.join(os.tmpdir(), 'uu-v1-shop-membership-b12-db-')
  )
  const data = path.join(folder, 'data')
  let postgres = null
  try {
    run('initdb', [
      '-D',
      data,
      '-U',
      'offers_test',
      '--auth=trust',
      '--no-locale',
      '--encoding=UTF8',
    ])
    postgres = await startNativePostgres(data, port)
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
          'offers_test',
          '-d',
          'postgres',
          '-At',
        ],
        text
      )
    const bootstrap = fs
      .readFileSync('tests/marketplace-security.cjs', 'utf8')
      .match(/await db\.exec\(`([\s\S]*?)`\)/)[1]
    sql(
      bootstrap +
        '\ncreate role service_role bypassrls;alter table auth.users add column confirmation_token text;create table auth.one_time_tokens(user_id uuid,token_type text,token_hash text);'
    )
    sql(`create schema extensions;create extension pgcrypto with schema extensions;
    create schema cron;create function cron.schedule(text,text,text) returns bigint language sql as $$select 1::bigint$$;
    create function auth.role() returns text language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claim.role',true),''),'authenticated')$$;
    create schema realtime;
    create table realtime.messages(id uuid default gen_random_uuid(),payload jsonb,event text,topic text,extension text default 'broadcast',private boolean);
    alter table realtime.messages enable row level security;
    grant usage on schema realtime to anon,authenticated;
    grant select on realtime.messages to authenticated;
    create function realtime.topic() returns text language sql stable as $$select current_setting('realtime.topic',true)$$;
    create function realtime.send(jsonb,text,text,boolean) returns void language sql security definer as $$insert into realtime.messages(payload,event,topic,private) values($1,$2,$3,$4)$$;`)

    // A deliberately ineligible fixture predates installed Auth triggers; no trigger bypass.
    sql(
      `insert into auth.users(id,email,email_confirmed_at) values('99999999-9999-4999-8999-999999999999','outside@example.com',now());`
    )
    const b12Migration = '202610190003_shop_membership_authority.sql'
    for (const file of fs
      .readdirSync('supabase/migrations')
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      // This is a historical B12 migration test.  Later canonical migrations
      // may legitimately depend on the membership tables B12 creates, so they
      // are not prerequisites and must never be loaded before this stage.
      if (file >= b12Migration) continue
      if (
        [
          '202610130007_staging_due_work_schedule.sql',
          '202610150006_notification_scheduler_transport_privacy.sql',
        ].includes(file)
      )
        continue
      let body = fs.readFileSync('supabase/migrations/' + file, 'utf8')
      if (file === '202610150004_notification_delivery_foundation.sql')
        body =
          body.slice(0, body.indexOf('-- An opaque scheduler token')) +
          '\ncommit;'
      try {
        sql(body)
      } catch (e) {
        throw Error('Local migration prerequisite ' + file + ': ' + e.message)
      }
    }
    console.log(
      'PASS isolated B12 prerequisites; later migrations and scheduler/network integrations excluded'
    )

    sql(
      fs
        .readFileSync('tests/shop-membership-b12-db.sql', 'utf8')
        .split('-- B12_APPLY')[0]
    )
    sql(
      fs.readFileSync(
        'supabase/migrations/202610190003_shop_membership_authority.sql',
        'utf8'
      )
    )
    const b12Assertions = fs
      .readFileSync('tests/shop-membership-b12-db.sql', 'utf8')
      .split('-- B12_APPLY')[1]
      .split('-- B12_POST_AUTHORITY')
    sql(b12Assertions[0])
    // B14 publishes Shop listings through the B12 entitlement evaluator, and
    // B15 reads that projection. They are explicit post-B12 test stages, not
    // generic prerequisites, so run the B12 non-regression assertions first.
    sql(
      fs.readFileSync(
        'supabase/migrations/202610190004_shop_product_publication.sql',
        'utf8'
      )
    )
    sql(
      fs.readFileSync(
        'supabase/migrations/202610190005_public_shop_projection.sql',
        'utf8'
      )
    )
    sql(b12Assertions[1])
    console.log(
      'PASS B12 actual migration, deterministic lifecycle/calendar/permissions/ownership/idempotency and unchanged existing authorities'
    )

    // Phase 1 Trial-first layer: the membership foundation predates Billing,
    // so the disposable database supplies only the otherwise-missing private
    // provider projection. It is fail-closed and cannot create coverage.
    sql(`create or replace function marketplace_private.is_verified_user()
      returns boolean language sql stable security definer set search_path='' as $$
        select auth.uid() is not null and exists(select 1 from auth.users u where u.id=auth.uid() and u.email_confirmed_at is not null)
      $$;
      revoke all on function marketplace_private.is_verified_user() from public,anon,authenticated,service_role;
      create or replace function marketplace_private.shop_provider_entitlements(p_owner uuid,p_at timestamptz)
      returns jsonb language sql stable security definer set search_path='' as $$select jsonb_build_object('status','none','effectiveTier',null)$$;
      revoke all on function marketplace_private.shop_provider_entitlements(uuid,timestamptz) from public,anon,authenticated,service_role;`)
    for (const file of [
      '20261122013000_shop_initial_paid_provisioning.sql',
      '20261122013200_shop_logo_storage.sql',
      '20261123120000_shop_initial_trial_provisioning.sql',
    ]) sql(fs.readFileSync('supabase/migrations/' + file, 'utf8'))
    const prerequisites = sql(`select array_to_string(array[
      coalesce(to_regprocedure('marketplace_private.is_verified_user()')::text,'<missing>'),
      coalesce(to_regprocedure('marketplace_private.shop_entitlements(uuid,timestamptz)')::text,'<missing>'),
      coalesce(to_regprocedure('marketplace_private.shop_provider_entitlements(uuid,timestamptz)')::text,'<missing>'),
      coalesce(to_regprocedure('public.marketplace_shop_membership()')::text,'<missing>'),
      coalesce(to_regprocedure('public.marketplace_claim_shop_trial(uuid)')::text,'<missing>'),
      coalesce(to_regprocedure('public.marketplace_provision_initial_paid_shop(jsonb,uuid)')::text,'<missing>'),
      coalesce(to_regprocedure('marketplace_private.can_provision_initial_shop(uuid,timestamptz)')::text,'<missing>'),
      coalesce(to_regclass('marketplace_private.shop_memberships')::text,'<missing>'),
      coalesce(to_regclass('marketplace_private.shop_membership_terms')::text,'<missing>'),
      coalesce(to_regclass('marketplace_private.shop_membership_commands')::text,'<missing>')
    ],'|')`).trim()
    assert(
      !prerequisites.includes('<missing>'),
      `Phase 1 prerequisites: ${prerequisites}`
    )
    sql(fs.readFileSync('supabase/migrations/20261124100000_shop_membership_verified_trial_reconciliation.sql','utf8'))
    // The deployed Shop Analysis body is intentionally much larger than this
    // contract fixture.  Preserve each of the security and entitlement
    // clauses the reconciliation bridge fingerprints, then prove it replaces
    // only the obsolete Western-email predicate.
    sql(`create function public.marketplace_shop_analysis(p_range text)
      returns jsonb language plpgsql stable security definer set search_path='' as $$
      declare actor uuid:=auth.uid(); shop uuid; membership jsonb; at_time timestamptz:=statement_timestamp();
      begin
        if actor is null or not coalesce(marketplace_private.is_western_user(),false) then
          raise exception 'Verified owner required.' using errcode='42501';
        end if;
        if p_range not in('week','month','last-month','year') or p_range is null then
          raise exception 'Invalid analysis range.' using errcode='23514';
        end if;
        select id into shop from public.shops where owner_id=actor;
        if not found then raise exception 'Eligible owned Shop required.' using errcode='42501'; end if;
        membership:=marketplace_private.shop_entitlements(actor,at_time);
        if not coalesce((membership->>'canUseShopAnalytics')::boolean,false) then
          raise exception 'Shop analytics entitlement required.' using errcode='42501';
        end if;
        return jsonb_build_object('source','real');
      end; $$;
      revoke all on function public.marketplace_shop_analysis(text) from public,anon,authenticated,service_role;
      grant execute on function public.marketplace_shop_analysis(text) to authenticated;`)
    sql(fs.readFileSync('supabase/migrations/20261124101000_shop_analysis_verified_access_reconciliation.sql','utf8'))
    sql(`do $$declare p pg_proc; d text; begin
      select * into p from pg_proc where oid='public.marketplace_shop_analysis(text)'::regprocedure;
      d:=pg_get_functiondef(p.oid);
      perform public.b12_assert(p.prosecdef,'Analysis reconciliation retains SECURITY DEFINER');
      perform public.b12_assert(p.proconfig @> array['search_path=""'],'Analysis reconciliation retains fixed search path');
      perform public.b12_assert(position('marketplace_private.is_western_user()' in d)=0,'Analysis reconciliation removes only the obsolete Western gate');
      perform public.b12_assert(position('marketplace_private.is_verified_user()' in d)>0,'Analysis reconciliation requires verified accounts');
      perform public.b12_assert(position('canUseShopAnalytics' in d)>0,'Analysis reconciliation preserves entitlement gate');
      perform public.b12_assert(has_function_privilege('authenticated',p.oid,'EXECUTE'),'authenticated retains Analysis read access');
      perform public.b12_assert(not has_function_privilege('anon',p.oid,'EXECUTE'),'anon remains unable to call Analysis');
    end;$$;`)
    console.log(
      'PASS Shop Analysis reconciliation: verified-only gate, entitlement/owner checks, hardened definer, and function grants'
    )
    sql(`set role authenticated;
      select set_config('request.jwt.claim.sub',public.b12_owner(23)::text,false);
      select public.b12_assert((public.marketplace_shop_membership()->>'reason')='no_shop','verified no-Shop read stays normal');
      select public.b12_assert((public.marketplace_shop_membership()->>'trialEligible')::boolean,'verified no-Shop owner is Trial eligible');
      select public.marketplace_claim_shop_trial('60000000-0000-4000-8000-000000000023');
      select public.b12_assert((public.marketplace_shop_membership()->>'canProvisionInitialShop')::boolean,'active Trial authorizes only initial Provision');
      select * from public.marketplace_provision_initial_paid_shop('{"name":"Trial Shop","category":"Electronics","description":"Trial owner"}','70000000-0000-4000-8000-000000000023');
      select public.b12_assert((public.marketplace_shop_membership()->>'canProvisionInitialShop')::boolean=false,'existing Shop cannot re-enter initial Provision');
      select public.b12_assert((public.marketplace_shop_membership()->>'canOperateShop')::boolean,'Trial owner operates the created Shop');
      select public.b12_reject('select public.marketplace_claim_shop_trial(''60000000-0000-4000-8000-000000000024'')','23505');
      select * from public.marketplace_provision_initial_paid_shop('{"name":"Second","category":"Electronics","description":"No"}','70000000-0000-4000-8000-000000000024');
      select public.b12_assert((select count(*)=1 from public.shops where owner_id=public.b12_owner(23)),'re-provision returns existing Shop without creating another');
      select set_config('request.jwt.claim.sub',public.b12_owner(24)::text,false);
      select public.b12_reject('select public.marketplace_shop_membership()','42501');
      select public.b12_reject('select public.marketplace_claim_shop_trial(gen_random_uuid())','42501');
      reset role;`)
    console.log(
      'PASS Phase 1 Trial-first migrations: verified no-Shop read, one Trial, Trial-to-Provision, no re-provision, and unverified denial'
    )
    // The Logo RPCs deliberately accept only the server's service role.  An
    // authenticated browser can neither inspect the private command table nor
    // invoke Prepare/Commit or read its own object from the private bucket.
    sql(`set role authenticated;
      select set_config('request.jwt.claim.sub',public.b12_owner(23)::text,false);
      select public.b12_reject('select * from marketplace_private.shop_logo_uploads','42501');
      select public.b12_reject(format('select public.marketplace_prepare_shop_logo(%L,gen_random_uuid(),null,repeat(''a'',64),repeat(''b'',64),16)',public.b12_owner(23)),'42501');
      select set_config('request.jwt.claim.sub',public.b12_owner(24)::text,false);
      select public.b12_reject(format('select public.marketplace_prepare_shop_logo(%L,gen_random_uuid(),null,repeat(''a'',64),repeat(''b'',64),16)',public.b12_owner(24)),'42501');
      reset role;
      select public.b12_assert((select public is false and file_size_limit=3145728 and allowed_mime_types=array['image/webp']::text[] from storage.buckets where id='shop-logos'),'private WebP-only Shop Logo bucket');
      select public.b12_assert(not has_table_privilege('anon','marketplace_private.shop_logo_uploads','SELECT,INSERT,UPDATE,DELETE'),'anon has no private Logo access');
      select public.b12_assert(not has_table_privilege('authenticated','marketplace_private.shop_logo_uploads','SELECT,INSERT,UPDATE,DELETE'),'authenticated has no private Logo access');
      select public.b12_assert(not has_function_privilege('authenticated','public.marketplace_prepare_shop_logo(uuid,uuid,uuid,text,text,integer)','EXECUTE'),'browser cannot prepare Logo upload');
      select public.b12_assert(not has_function_privilege('authenticated','public.marketplace_commit_shop_logo(uuid,uuid)','EXECUTE'),'browser cannot commit Logo upload');
      select public.b12_assert(has_function_privilege('service_role','public.marketplace_prepare_shop_logo(uuid,uuid,uuid,text,text,integer)','EXECUTE'),'service role can prepare Logo upload');
      select public.b12_assert(has_function_privilege('service_role','public.marketplace_commit_shop_logo(uuid,uuid)','EXECUTE'),'service role can commit Logo upload');
      do $$declare f record;begin
        for f in select p.* from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('marketplace_prepare_shop_logo','marketplace_commit_shop_logo') loop
          perform public.b12_assert(f.prosecdef and f.proconfig @> array['search_path=""'],'Logo RPC is hardened definer');
        end loop;
      end;$$;
      set role service_role;
      select set_config('request.jwt.claim.role','service_role',false);
      select public.b12_assert((public.marketplace_prepare_shop_logo(public.b12_owner(23),'80000000-0000-4000-8000-000000000023',null,repeat('a',64),repeat('b',64),16)->>'path')=public.b12_owner(23)::text||'/80000000-0000-4000-8000-000000000023.webp','prepared path binds owner and action');
      reset role;
      insert into storage.objects(bucket_id,name,metadata) values('shop-logos',public.b12_owner(23)::text||'/80000000-0000-4000-8000-000000000023.webp','{}'::jsonb);
      set role service_role;
      select set_config('request.jwt.claim.role','service_role',false);
      select public.b12_assert(public.marketplace_commit_shop_logo(public.b12_owner(23),'80000000-0000-4000-8000-000000000023')=public.b12_owner(23)::text||'/80000000-0000-4000-8000-000000000023.webp','commit stores prepared Logo path');
      reset role;
      select public.b12_assert((select logo_path=public.b12_owner(23)::text||'/80000000-0000-4000-8000-000000000023.webp' from public.shops where owner_id=public.b12_owner(23)),'Shop stores only committed Logo path');
      set role service_role;
      select set_config('request.jwt.claim.role','service_role',false);
      select public.b12_assert((public.marketplace_prepare_shop_logo(public.b12_owner(23),'80000000-0000-4000-8000-000000000023',null,repeat('a',64),repeat('b',64),16)->>'complete')::boolean,'duplicate Prepare is idempotent after commit');
      select public.b12_assert(public.marketplace_commit_shop_logo(public.b12_owner(23),'80000000-0000-4000-8000-000000000023')=public.b12_owner(23)::text||'/80000000-0000-4000-8000-000000000023.webp','duplicate Commit is idempotent');
      select public.b12_reject(format('select public.marketplace_prepare_shop_logo(%L,''80000000-0000-4000-8000-000000000023'',null,repeat(''a'',64),repeat(''b'',64),16)',public.b12_owner(22)),'23505');
      select public.b12_reject(format('select public.marketplace_prepare_shop_logo(%L,''81000000-0000-4000-8000-000000000023'',null,repeat(''a'',64),repeat(''b'',64),16)',public.b12_owner(23)),'23505');
      select public.marketplace_prepare_shop_logo(public.b12_owner(23),'82000000-0000-4000-8000-000000000023','80000000-0000-4000-8000-000000000023',repeat('c',64),repeat('d',64),16);
      select public.b12_reject(format('select public.marketplace_commit_shop_logo(%L,''82000000-0000-4000-8000-000000000023'')',public.b12_owner(23)),'23514');
      reset role;
      select public.b12_assert((select logo_path=public.b12_owner(23)::text||'/80000000-0000-4000-8000-000000000023.webp' from public.shops where owner_id=public.b12_owner(23)),'failed replacement preserves committed Logo');
      set role authenticated;
      select set_config('request.jwt.claim.sub',public.b12_owner(23)::text,false);
      select public.b12_assert((select count(*)=0 from storage.objects where bucket_id='shop-logos'),'owner cannot read private Logo object directly');
      select set_config('request.jwt.claim.sub',public.b12_owner(22)::text,false);
      select public.b12_assert((select count(*)=0 from storage.objects where bucket_id='shop-logos'),'other user cannot read private Logo object directly');
      reset role;`)
    console.log(
      'PASS Phase 1 Logo migration: private bucket, service-only command binding, idempotency, stale replacement safety, direct-access denial, and committed Logo preservation'
    )
    const args = [
      '-X',
      '-v',
      'ON_ERROR_STOP=1',
      '-v',
      'VERBOSITY=verbose',
      '-h',
      '127.0.0.1',
      '-p',
      String(port),
      '-U',
      'offers_test',
      '-d',
      'postgres',
      '-At',
    ]
    const race = async (one, two, error, inspect) => {
      const children = []
      const connection = (name) => {
        const p = spawn(bin('psql'), args, {
          env: { ...env, PGAPPNAME: name },
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe'],
        })
        children.push(p)
        const result = { p, out: '', err: '' }
        p.stdout.on('data', (d) => (result.out += d))
        p.stderr.on('data', (d) => (result.err += d))
        result.done = new Promise((resolve, reject) => {
          p.on('error', reject)
          p.on('exit', (code) => resolve(code))
        })
        return result
      }
      let timer
      try {
        const a = connection('b12_race_first')
        const locked = new Promise((resolve, reject) => {
          timer = setTimeout(
            () => reject(Error('B12 race lock deadline')),
            10000
          )
          a.p.stdout.on('data', () => {
            if (a.out.includes('B12_LOCKED')) resolve()
          })
          a.p.on('exit', () => {
            if (!a.out.includes('B12_LOCKED')) reject(Error(a.err))
          })
        })
        a.p.stdin.write('begin;' + one + '\n\\echo B12_LOCKED\n')
        await locked
        clearTimeout(timer)
        if (inspect) inspect()
        const b = connection('b12_race_second')
        b.p.stdin.end(two + '\n')
        // Prove overlap on the database server; process startup timing alone is
        // insufficient evidence that the competing statement actually waited.
        let blocked = false
        for (let attempt = 0; attempt < 40 && !blocked; attempt++) {
          blocked =
            sql(
              "select coalesce(bool_or(wait_event_type='Lock'),false) from pg_stat_activity where application_name='b12_race_second';"
            ).trim() === 't'
          if (!blocked) await new Promise((resolve) => setTimeout(resolve, 50))
        }
        assert(
          blocked,
          'second native connection must be waiting on the held domain/command lock'
        )
        a.p.stdin.end('select pg_sleep(0.2);commit;\n\\q\n')
        assert.equal(await a.done, 0, a.err)
        const code = await b.done
        if (error) {
          assert.notEqual(code, 0)
          assert(b.err.includes(error), b.err)
        } else assert.equal(code, 0, b.err)
      } finally {
        clearTimeout(timer)
        for (const c of children) if (c.exitCode === null) c.kill()
      }
    }

    const trial = (owner, action, at = '2027-01-31 17:00Z') =>
      `select marketplace_private.shop_membership_command('${owner}','trial','${action}','{}','${at}');`
    const a = '00000000-0000-4000-8000-000000000020'
    await race(
      trial(a, '10000000-0000-4000-8000-000000000020'),
      trial(a, '20000000-0000-4000-8000-000000000020'),
      '23505',
      () =>
        sql(
          `select public.b12_assert(marketplace_private.shop_entitlements('${a}','2027-02-01')->>'status' is null,'concurrent read never observes uncommitted Trial');`
        )
    )
    sql(
      `select public.b12_assert((select count(*)=1 from marketplace_private.shop_membership_terms where owner_id='${a}'),'one concurrent Trial');`
    )
    const b = '00000000-0000-4000-8000-000000000021'
    const buy = `select public.b12_buy('${b}','2027-01-01 17:00Z','plus','one_month','race-initial');`
    sql(buy)
    const command = (kind, proof) =>
      `select marketplace_private.shop_membership_command('${b}','${kind}',gen_random_uuid(),jsonb_build_object('expectedRevision',1,'expectedCycle',(select cycle_id from marketplace_private.shop_memberships where owner_id='${b}'),'proof','${proof}','tier','plus','mode','one_month','currency','CAD','amountCents',case when '${kind}'='purchase' then 299 else 155 end),'2027-01-16 17:00Z');`
    await race(
      command('purchase', 'race-renew'),
      command('upgrade', 'race-upgrade'),
      null
    )
    sql(
      `select public.b12_assert((select count(*)=1 from marketplace_private.shop_membership_commands where owner_id='${b}' and result->>'outcome'='reconciliation_required'),'stale paid race preserved for reconciliation');select public.b12_assert((select count(*)=2 from marketplace_private.shop_membership_terms where owner_id='${b}'),'one renewal only');`
    )
    const c = '00000000-0000-4000-8000-000000000022'
    sql(
      `select public.b12_buy('${c}','2027-01-01 17:00Z','plus','one_month','pending-initial');select public.b12_cmd('${c}','mode','2027-01-02 17:00Z','{"mode":"auto_renew","consent":"authorized"}');`
    )
    await race(
      `select public.b12_cmd('${c}','pending','2027-03-01 17:00Z','{"reference":"pending-race"}');select public.b12_cmd('${c}','mode','2027-03-01 17:00Z','{"mode":"one_month"}');`,
      trial(c, '30000000-0000-4000-8000-000000000022', '2027-03-01 17:00Z'),
      '23505'
    )
    const d = '00000000-0000-4000-8000-000000000017'
    sql(
      `select public.b12_buy('${d}','2027-01-01 17:00Z','plus','one_month','upgrade-race-initial');`
    )
    const upgradeId = '40000000-0000-4000-8000-000000000017'
    const upgrade = `select marketplace_private.shop_membership_command('${d}','upgrade','${upgradeId}','{"expectedRevision":1,"proof":"upgrade-race-same","currency":"CAD","amountCents":155}','2027-01-16 17:00Z');`
    await race(upgrade, upgrade, null)
    sql(
      `select public.b12_assert((select count(*)=1 from marketplace_private.shop_membership_commands where owner_id='${d}' and action='upgrade'),'duplicate upgrade exactly once');`
    )
    const e = '00000000-0000-4000-8000-000000000018'
    sql(
      `select public.b12_buy('${e}','2027-01-01 17:00Z','plus','one_month','expiry-initial');`
    )
    await race(
      `select public.b12_buy('${e}','2027-02-06 17:00Z','pro','one_month','expiry-reactivate');`,
      trial(e, '50000000-0000-4000-8000-000000000018', '2027-02-06 17:00Z'),
      '23505'
    )
    // Two server commands can be prepared against the same committed Logo,
    // but the owner advisory lock lets only one commit.  The stale command
    // fails closed instead of replacing the newer object.
    const logoA = '83000000-0000-4000-8000-000000000023'
    const logoB = '84000000-0000-4000-8000-000000000023'
    const owner23 = '00000000-0000-4000-8000-000000000023'
    const newLogoA = `${owner23}/${logoA}.webp`
    const newLogoB = `${owner23}/${logoB}.webp`
    sql(`set role service_role;
      select set_config('request.jwt.claim.role','service_role',false);
      select public.marketplace_prepare_shop_logo('${owner23}','${logoA}','80000000-0000-4000-8000-000000000023',repeat('e',64),repeat('f',64),16);
      select public.marketplace_prepare_shop_logo('${owner23}','${logoB}','80000000-0000-4000-8000-000000000023',repeat('a',64),repeat('c',64),16);
      reset role;
      insert into storage.objects(bucket_id,name,metadata) values('shop-logos','${newLogoA}','{}'::jsonb),('shop-logos','${newLogoB}','{}'::jsonb);`)
    const logoCommit = (action) =>
      `set role service_role;select set_config('request.jwt.claim.role','service_role',false);select public.marketplace_commit_shop_logo('${owner23}','${action}');`
    await race(logoCommit(logoA), logoCommit(logoB), '23514')
    sql(`select public.b12_assert((select logo_path='${newLogoA}' from public.shops where owner_id='${owner23}'),'concurrent Logo commit keeps the first committed path');
      select public.b12_assert((select state='committed' from marketplace_private.shop_logo_uploads where id='${logoA}'),'first concurrent Logo command commits');
      select public.b12_assert((select state='pending' from marketplace_private.shop_logo_uploads where id='${logoB}'),'stale concurrent Logo command remains retry-safe but cannot overwrite');`)
    console.log(
      'PASS B12 observed native lock races: Trial, renewal/upgrade, unresolved renewal/Trial, duplicate upgrade, exact expiry renewal; concurrent reads remain atomic'
    )
    console.log(
      'PASS Phase 1 Logo concurrent commit: owner lock serializes competing uploads and stale path binding prevents overwrite'
    )
  } finally {
    if (postgres && postgres.exitCode === null) postgres.kill()
  }
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
