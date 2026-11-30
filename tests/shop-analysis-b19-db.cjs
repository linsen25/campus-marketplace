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
        [
          '-X',
          '-At',
          '-h',
          '127.0.0.1',
          '-p',
          String(port),
          '-U',
          'offers_test',
          '-d',
          'postgres',
          '-c',
          'select 1',
        ],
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

async function crudRaces(sql, race) {
  const actor =
    "select set_config('request.jwt.claim.sub',public.b14_owner(81)::text,false);set role authenticated;"
  const cost = (value) =>
    actor +
    "select public.marketplace_shop_product_cost((select lid from public.b18_scope where kind='cost'),'{\"amountCents\":" +
    value +
    ',"currency":"CAD","revision":3}\');'
  await race(cost(100), cost(200), '40001')
  sql(
    "select public.b14_assert((select amount_cents=100 and revision=4 from marketplace_private.shop_product_costs where listing_origin_id=(select lid from public.b18_scope where kind='cost')),'stale concurrent cost denied')"
  )
  const create =
    actor +
    'select public.marketplace_shop_expenses(\'create\',\'{"id":"18900000-0000-4000-8000-000000000001","amountCents":100,"currency":"CAD","on":"2024-01-01","kind":"Other","description":"race"}\');'
  await race(create, create, null)
  sql(
    "select public.b14_assert((select count(*)=1 from marketplace_private.shop_expenses where id='18900000-0000-4000-8000-000000000001'),'concurrent create one row')"
  )
  const update = (value) =>
    actor +
    'select public.marketplace_shop_expenses(\'update\',\'{"id":"18900000-0000-4000-8000-000000000001","amountCents":' +
    value +
    ',"currency":"CAD","on":"2024-01-01","kind":"Other","description":"race","revision":1}\');'
  await race(update(200), update(300), '40001')
  sql(
    "select public.b14_assert((select amount_cents=200 and revision=2 from marketplace_private.shop_expenses where id='18900000-0000-4000-8000-000000000001'),'stale expense edit denied')"
  )
}
async function captureRaces(sql, race) {
  const actor =
    "select public.b07_actor('11111111-1111-4111-8111-111111111111');set role authenticated;"
  const accept = (kind) =>
    actor +
    "select public.marketplace_accept_offer((select offer from public.b18_scope where kind='" +
    kind +
    "'),(select cmd from public.b18_scope where kind='" +
    kind +
    "'),(select batch from public.b18_scope where kind='" +
    kind +
    "'));"
  const cost = (kind) =>
    actor +
    "select public.marketplace_shop_product_cost((select lid from public.b18_scope where kind='" +
    kind +
    '\'),\'{"amountCents":100,"currency":"CAD","revision":0}\');'
  await race(accept('duplicate-race'), accept('duplicate-race'), null)
  sql(
    "select public.b14_assert((select count(*)=1 from marketplace_private.shop_order_cost_snapshots where listing_origin_id=(select lid from public.b18_scope where kind='duplicate-race')),'concurrent Accept one snapshot')"
  )
  await race(cost('cost-first'), accept('cost-first'), null)
  sql(
    "select public.b14_assert((select amount_cents=100 from marketplace_private.shop_order_cost_snapshots where listing_origin_id=(select lid from public.b18_scope where kind='cost-first')),'cost-first freezes committed value')"
  )
  await race(accept('accept-first'), cost('accept-first'), null)
  sql(
    "select public.b14_assert((select amount_cents is null from marketplace_private.shop_order_cost_snapshots where listing_origin_id=(select lid from public.b18_scope where kind='accept-first')),'Accept-first freezes missing cost permanently')"
  )
}
async function main() {
  const port = await new Promise((resolve) => {
    const s = net.createServer()
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port
      s.close(() => resolve(p))
    })
  })
  // IDE/antivirus locks can hold repository artifacts on Windows. This
  // disposable native cluster has no project-artifact dependency.
  const folder = fs.mkdtempSync(
    path.join(os.tmpdir(), 'uu-v1-shop-analysis-b19-db-')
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
    for (const file of fs
      .readdirSync('supabase/migrations')
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      // B19 validates the pre-provider Analytics contract.  Later provider,
      // billing, import, and reconciliation migrations form independent test
      // domains and have their own isolated harnesses.
      if (file >= '20261023015435') continue
      if (
        [
          '202610130007_staging_due_work_schedule.sql',
          '202610190003_shop_membership_authority.sql',
          '202610190004_shop_product_publication.sql',
          '202610190005_public_shop_projection.sql',
          '202610190006_shop_favorites.sql',
          '202610190007_discovery_activity_facts.sql',
          '202610190008_shop_costs_expenses.sql',
          '202610200001_shop_analysis.sql',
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
        if (file === '202609290001_marketplace.sql')
          sql(
            "insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data) values('00000000-0000-4000-8000-000000000091','b15_legacy@uwo.ca',clock_timestamp(),'{\"display_name\":\"B15_Legacy\"}');"
          )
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
    const capture = process.argv.includes('--capture-fixture')
    if (!capture) {
      sql(
        fs.readFileSync(
          'supabase/migrations/202610190004_shop_product_publication.sql',
          'utf8'
        )
      )
      const helpers = fs
        .readFileSync('tests/shop-products-b14-db.sql', 'utf8')
        .split('-- APPLY_B14')[1]
        .split('do $$declare lid uuid;cmd')[0]
      sql(helpers)
      sql(
        fs.readFileSync(
          'supabase/migrations/202610190005_public_shop_projection.sql',
          'utf8'
        )
      )
      sql(
        fs.readFileSync(
          'supabase/migrations/202610190006_shop_favorites.sql',
          'utf8'
        )
      )
      sql(
        fs
          .readFileSync('tests/discovery-facts-b17-db.sql', 'utf8')
          .split('-- APPLY_B17')[0]
      )
      sql(
        fs.readFileSync(
          'supabase/migrations/202610190007_discovery_activity_facts.sql',
          'utf8'
        )
      )
      sql(
        fs
          .readFileSync('tests/discovery-facts-b17-db.sql', 'utf8')
          .split('-- APPLY_B17')[1]
      )
      sql(
        fs
          .readFileSync('tests/shop-products-b14-history.sql', 'utf8')
          .split('-- AFTER_B14')[1]
      )
      sql(fs.readFileSync('tests/discovery-facts-b17-sales.sql', 'utf8'))
    } else {
      sql(
        fs.readFileSync(
          'supabase/migrations/202610190005_public_shop_projection.sql',
          'utf8'
        )
      )
      sql(
        fs.readFileSync(
          'supabase/migrations/202610190006_shop_favorites.sql',
          'utf8'
        )
      )
      sql(
        fs.readFileSync(
          'supabase/migrations/202610190007_discovery_activity_facts.sql',
          'utf8'
        )
      )
    }
    sql(
      "create table public.b18_prior_functions as select p.oid,pg_get_functiondef(p.oid) def from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in('public','marketplace_private') and p.prokind='f'"
    )
    sql(
      'create table public.b18_prior_orders as select id,to_jsonb(o) original from public.orders o'
    )
    sql(
      fs.readFileSync(
        'supabase/migrations/202610190008_shop_costs_expenses.sql',
        'utf8'
      )
    )
    sql(
      fs.readFileSync(
        capture
          ? 'tests/shop-costs-b18-capture.sql'
          : 'tests/shop-costs-b18-db.sql',
        'utf8'
      )
    )
    sql(
      fs.readFileSync(
        'supabase/migrations/202610200001_shop_analysis.sql',
        'utf8'
      )
    )
    sql(
      fs.readFileSync(
        capture
          ? 'tests/shop-analysis-b19-sales.sql'
          : 'tests/shop-analysis-b19-db.sql',
        'utf8'
      )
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
    if (!capture) {
      sql('create database b19_matrix')
      const matrixArgs = args.map((x) => (x === 'postgres' ? 'b19_matrix' : x))
      const matrix = (text) => run('psql', matrixArgs, text)
      matrix(
        fs
          .readFileSync('tests/shop-analysis-b19-matrix.sql', 'utf8')
          .split('-- MATRIX_ASSERT')[0]
      )
      matrix(
        sql(
          "select pg_get_functiondef('marketplace_private.completed_order_facts(uuid,timestamptz,timestamptz)'::regprocedure)"
        )
      )
      matrix(
        fs.readFileSync(
          'supabase/migrations/202610200001_shop_analysis.sql',
          'utf8'
        )
      )
      matrix(
        fs
          .readFileSync('tests/shop-analysis-b19-matrix.sql', 'utf8')
          .split('-- MATRIX_ASSERT')[1]
      )
      console.log(
        'PASS B19 isolated projection-state matrix using actual B17 completion function and B19 RPC; read-shaped synthetic facts, not real financial execution'
      )
    }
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
        const a = connection('b16_race_first')
        const locked = new Promise((resolve, reject) => {
          timer = setTimeout(
            () => reject(Error('B14 race lock deadline')),
            10000
          )
          a.p.stdout.on('data', () => {
            if (a.out.includes('B16_LOCKED')) resolve()
          })
          a.p.on('exit', () => {
            if (!a.out.includes('B16_LOCKED')) reject(Error(a.err))
          })
        })
        a.p.stdin.write('begin;' + one + '\n\\echo B16_LOCKED\n')
        await locked
        clearTimeout(timer)
        if (inspect) inspect()
        const b = connection('b16_race_second')
        b.p.stdin.end(two + '\n')
        // Prove overlap on the database server; process startup timing alone is
        // insufficient evidence that the competing statement actually waited.
        let blocked = false
        for (let attempt = 0; attempt < 40 && !blocked; attempt++) {
          blocked =
            sql(
              "select coalesce(bool_or(wait_event_type='Lock'),false) from pg_stat_activity where application_name='b16_race_second';"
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

    if (capture) {
      await captureRaces(sql, race)
      sql(
        fs.readFileSync(
          'supabase/migrations/202610190004_shop_product_publication.sql',
          'utf8'
        )
      )
      sql(fs.readFileSync('tests/shop-costs-b18-guards.sql', 'utf8'))
      console.log(
        'PASS B18 isolated pre-B14 Accept seam: atomic snapshots, retries and observed locks; guards subsequently installed and verified CLOSED'
      )
    } else {
      await crudRaces(sql, race)
      console.log(
        'PASS B18 current-schema migration, owner CRUD, privacy, retention, historical preservation and observed concurrency'
      )
    }
  } finally {
    if (postgres && postgres.exitCode === null) postgres.kill()
  }
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
