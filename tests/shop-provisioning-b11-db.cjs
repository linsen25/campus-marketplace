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
  // Do not create or delete repository artifacts: a local IDE/AV may hold
  // that directory. Native PostgreSQL state belongs in an isolated temp path.
  const folder = fs.mkdtempSync(
    path.join(os.tmpdir(), 'uu-v1-shop-provisioning-b11-db-')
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
      // B11 is the historical Shop-profile contract. Newer reconciliation
      // bridges intentionally validate deployed function fingerprints and are
      // covered in their own contract tests; they are not bootstrap input.
      if (file >= '20261100000000') continue
      if (
        [
          '202610130007_staging_due_work_schedule.sql',
          '202610190002_shop_profile_provisioning.sql',
          '202610260003_free_beta_shop_authority.sql',
          '202610150006_notification_scheduler_transport_privacy.sql',
          // Native B11 has no HTTP/Vault extension. This environment-only
          // worker authority is outside Shop provisioning and is covered by
          // its own integration checks.
          '20261113044824_canonical_environment_runtime_authority.sql',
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

    const fixture = fs.readFileSync(
      'tests/shop-provisioning-b11-db.sql',
      'utf8'
    )
    const [before, after] = fixture.split('-- B11_APPLY_APPROVED_MIGRATION')
    assert(before && after, 'approved migration boundary')
    sql(before)
    sql(
      fs.readFileSync(
        'supabase/migrations/202610190002_shop_profile_provisioning.sql',
        'utf8'
      )
    )
    sql(after)
    console.log(
      'PASS B11 actual forward migration, unchanged data/policies/grants/constraints, RPC validation, owner isolation, anon/unverified/non-Western denial, GET/PATCH SQL, rollback retry and no entitlement/publication/payment'
    )
    const as = (id) =>
      `set role authenticated;select public.b11_actor('${id}');`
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
    const race = async (one, two, error) => {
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
        const a = connection('b11_race_first')
        const locked = new Promise((resolve, reject) => {
          timer = setTimeout(
            () => reject(Error('B11 race lock deadline')),
            10000
          )
          a.p.stdout.on('data', () => {
            if (a.out.includes('B11_LOCKED')) resolve()
          })
          a.p.on('exit', () => {
            if (!a.out.includes('B11_LOCKED')) reject(Error(a.err))
          })
        })
        a.p.stdin.write('begin;' + one + '\n\\echo B11_LOCKED\n')
        await locked
        clearTimeout(timer)
        const b = connection('b11_race_second')
        b.p.stdin.end(two + '\n')
        // Prove overlap on the database server; process startup timing alone is
        // insufficient evidence that the competing statement actually waited.
        let blocked = false
        for (let attempt = 0; attempt < 40 && !blocked; attempt++) {
          blocked =
            sql(
              "select coalesce(bool_or(wait_event_type='Lock'),false) from pg_stat_activity where application_name='b11_race_second';"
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

    const owner = '00000000-0000-4000-8000-000000000006'
    const create = (id) =>
      as(id) +
      `select * from public.marketplace_create_shop('{"name":"Concurrent Shop","category":"Electronics","description":"Concurrent profile"}');`
    await race(create(owner), create(owner), '23505')
    sql(
      `select public.b11_assert((select count(*)=1 from public.shops where owner_id='${owner}'),'one concurrent Shop');`
    )
    const beforeRetry = sql(
      as(owner) + `select row_to_json(s) from public.shops s;`
    )
      .trim()
      .split('\n')
      .at(-1)
    sql(
      as(owner) +
        `select public.b11_reject($q$select * from public.marketplace_create_shop('{"name":"Overwrite","category":"Electronics","description":"Overwrite"}')$q$,'23505');`
    )
    assert.equal(
      sql(as(owner) + `select row_to_json(s) from public.shops s;`)
        .trim()
        .split('\n')
        .at(-1),
      beforeRetry
    )
    const children = [
      '00000000-0000-4000-8000-000000000007',
      '00000000-0000-4000-8000-000000000008',
    ].map(
      (id) =>
        new Promise((resolve, reject) => {
          const p = spawn(bin('psql'), args, {
            env,
            windowsHide: true,
            stdio: ['pipe', 'pipe', 'pipe'],
          })
          let stderr = ''
          p.stderr.on('data', (d) => (stderr += d))
          p.stdout.resume()
          p.on('error', reject)
          p.on('exit', (code) =>
            code === 0 ? resolve() : reject(Error(stderr))
          )
          p.stdin.end(create(id))
        })
    )
    await Promise.all(children)
    sql(
      `select public.b11_assert((select count(*)=2 from public.shops where owner_id in('00000000-0000-4000-8000-000000000007','00000000-0000-4000-8000-000000000008')),'different owners concurrent creation isolated');`
    )
    console.log(
      'PASS B11 observed native unique-key lock race: one insert/one 23505; fresh-session retry preserves identity/timestamps; different owners concurrent creation'
    )
  } finally {
    if (postgres && postgres.exitCode === null) postgres.kill()
  }
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
