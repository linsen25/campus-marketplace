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
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'uu-v1-shop-products-b14-db-'))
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
    for (const file of fs
      .readdirSync('supabase/migrations')
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      // B14 validates the pre-provider Shop product contract. Later
      // provider, billing, import and reconciliation domains are covered by
      // their own isolation tests and depend on B12 being installed first.
      if (file >= '20261023015435') continue
      if (
        [
          '202610130007_staging_due_work_schedule.sql',
          '202610190003_shop_membership_authority.sql',
          '202610190005_public_shop_projection.sql',
          '202610190004_shop_product_publication.sql',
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
      'PASS isolated current-schema prerequisites; scheduler/network integrations excluded'
    )

    sql(
      fs.readFileSync(
        'supabase/migrations/202610190003_shop_membership_authority.sql',
        'utf8'
      )
    )
    sql(
      fs
        .readFileSync('tests/shop-products-b14-db.sql', 'utf8')
        .split('-- APPLY_B14')[0]
    )

    let history = fs.readFileSync('tests/offers-b07-db.sql', 'utf8')
    history = history
      .slice(0, history.indexOf('do $$<<b07>>'))
      .replace(
        'select id,false from public.profiles;',
        'select id,false from public.profiles on conflict do nothing;'
      )
      .replace(
        'meeting_location,preferred_payment_mode)',
        'meeting_location,preferred_payment_mode,listing_channel)'
      )
      .replace(
        "'B07 test location','external')",
        "'B07 test location','external','shop')"
      )
      .replace(
        'perform public.marketplace_finalize_listing(lid);',
        'update public.listings set published_at=clock_timestamp() where id=lid;'
      )
    sql(history)
    sql(
      fs
        .readFileSync('tests/shop-products-b14-history.sql', 'utf8')
        .split('-- AFTER_B14')[0]
    )
    sql(
      fs.readFileSync(
        'supabase/migrations/202610190004_shop_product_publication.sql',
        'utf8'
      )
    )
    // B15 reads depend on the B12 evaluator; apply only after its explicit stage.
    sql(
      fs.readFileSync(
        'supabase/migrations/202610190005_public_shop_projection.sql',
        'utf8'
      )
    )
    sql(
      fs
        .readFileSync('tests/shop-products-b14-history.sql', 'utf8')
        .split('-- AFTER_B14')[1]
    )

    sql(
      fs
        .readFileSync('tests/shop-products-b14-db.sql', 'utf8')
        .split('-- APPLY_B14')[1]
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
    const race = async (one, two, error, inspect, releaseDelay = 0.2) => {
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
        const a = connection('b14_race_first')
        const locked = new Promise((resolve, reject) => {
          timer = setTimeout(
            () => reject(Error('B14 race lock deadline')),
            10000
          )
          a.p.stdout.on('data', () => {
            if (a.out.includes('B14_LOCKED')) resolve()
          })
          a.p.on('exit', () => {
            if (!a.out.includes('B14_LOCKED')) reject(Error(a.err))
          })
        })
        a.p.stdin.write('begin;' + one + '\n\\echo B14_LOCKED\n')
        await locked
        clearTimeout(timer)
        if (inspect) inspect()
        const b = connection('b14_race_second')
        b.p.stdin.end(two + '\n')
        // Prove overlap on the database server; process startup timing alone is
        // insufficient evidence that the competing statement actually waited.
        let blocked = false
        for (let attempt = 0; attempt < 40 && !blocked; attempt++) {
          blocked =
            sql(
              "select coalesce(bool_or(wait_event_type='Lock'),false) from pg_stat_activity where application_name='b14_race_second';"
            ).trim() === 't'
          if (!blocked) await new Promise((resolve) => setTimeout(resolve, 50))
        }
        assert(
          blocked,
          'second native connection must be waiting on the held domain/command lock'
        )
        a.p.stdin.end(`select pg_sleep(${releaseDelay});commit;\n\\q\n`)
        assert.equal(await a.done, 0, a.err)
        const code = await b.done
        if (error) {
          assert.notEqual(code, 0)
          assert(b.err.includes(error), b.err)
        } else assert.equal(code, 0, b.err)
        return { one: a.out, two: b.out }
      } finally {
        clearTimeout(timer)
        for (const c of children) if (c.exitCode === null) c.kill()
      }
    }

    const a = sql('select public.b14_draft(81)::text;').trim(),
      b = sql('select public.b14_draft(81)::text;').trim()
    const actor =
      "select set_config('request.jwt.claim.sub',public.b14_owner(81)::text,false);"
    await race(
      actor + "select public.marketplace_finalize_listing('" + a + "');",
      actor + "select public.marketplace_finalize_listing('" + b + "');",
      '23514'
    )
    sql(
      "select public.b14_assert((select count(*)=40 from public.listings where seller_id=public.b14_owner(81) and published_at is not null and status in('available','pending','reserved')),'last-slot race stays at 40');"
    )
    await race(
      actor + "select public.marketplace_finalize_listing('" + a + "');",
      actor + "select public.marketplace_finalize_listing('" + a + "');",
      null
    )
    sql(
      "select public.b14_buy(88,'pro',clock_timestamp()-interval '1 month 2 days');select public.b14_fill(88,40);"
    )
    const downgradeDraft = sql('select public.b14_draft(88)::text;').trim()
    await race(
      "select public.b14_buy(88,'plus',clock_timestamp());",
      "select set_config('request.jwt.claim.sub',public.b14_owner(88)::text,false);select public.marketplace_finalize_listing('" +
        downgradeDraft +
        "');",
      '23514'
    )
    sql(
      "select public.b14_assert((select count(*)=40 from public.listings where seller_id=public.b14_owner(88) and published_at is not null),'concurrent downgrade preserves all 40');"
    )
    sql(
      "select public.b14_buy(89,'plus',(timezone('America/Toronto',clock_timestamp()-interval '432000 seconds'+interval '2 seconds')-interval '1 month') at time zone 'America/Toronto');"
    )
    const expiryDraft = sql('select public.b14_draft(89)::text;').trim()
    await race(
      'select 1 from marketplace_private.shop_memberships where owner_id=public.b14_owner(89) for update;',
      "select set_config('request.jwt.claim.sub',public.b14_owner(89)::text,false);select public.marketplace_finalize_listing('" +
        expiryDraft +
        "');",
      '42501',
      () =>
        assert.equal(
          sql(
            "select marketplace_private.shop_entitlements(public.b14_owner(89),clock_timestamp())->>'status';"
          ).trim(),
          'grace',
          'Grace is still active while the publication waits'
        ),
      2.5
    )
    sql(
      "select public.b14_assert((select published_at is null from public.listings where id='" +
        expiryDraft +
        "'),'expiry after lock wait leaves unpublished');"
    )
    console.log(
      'PASS B14 actual PostgreSQL: ownership, quota/tier/Grace/Trial/Suspended, downgrade retention, authenticated media/CRUD, historical Order completion/snapshots, new transaction denial, same-ID retries; observed last-slot, duplicate-finalize, downgrade and real Grace-expiry lock races'
    )
  } finally {
    if (postgres && postgres.exitCode === null) postgres.kill()
  }
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
