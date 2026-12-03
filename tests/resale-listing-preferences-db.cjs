const assert = require('node:assert/strict')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')

const root = path.resolve(__dirname, '..')
const migration = path.join(
  root,
  'supabase/migrations/20261130215621_resale_listing_preferences.sql'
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
  })
  assert.equal(
    result.status,
    0,
    `${name}: ${result.stderr || result.error?.message}`
  )
  return result.stdout || ''
}
async function freePort() {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}
async function waitForPostgres(port, child) {
  let stderr = ''
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString()
  })
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (child.exitCode !== null)
      throw new Error(`postgres exited during startup: ${stderr}`)
    const ready = spawnSync(
      bin('pg_isready'),
      ['-h', '127.0.0.1', '-p', String(port), '-d', 'postgres'],
      { env, windowsHide: true }
    )
    if (ready.status === 0) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(`postgres did not become ready: ${stderr}`)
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
  assert.ok(fs.existsSync(migration), 'formal migration must exist')
  const port = await freePort()
  const folder = fs.mkdtempSync(
    path.join(os.tmpdir(), 'uu-resale-preferences-db-')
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
    'preferences_test',
    '-d',
    'postgres',
  ]
  let postgres
  const a = '10000000-0000-4000-8000-000000000001'
  const b = '20000000-0000-4000-8000-000000000002'
  const c = '30000000-0000-4000-8000-000000000003'
  const sql = (source) => run('psql', args, source)
  const validMeeting = `'{"preferredFulfillment":"ON_CAMPUS","meetingArea":"ON_CAMPUS","meetingLocation":{"label":"Library","provider":"google","placeId":"abcdef"},"meetingLocationDetail":"Door A","estimatedDeliveryFee":"0.00","preferredPaymentMode":"in_person"}'::jsonb`
  const validDelivery = `'{"preferredFulfillment":"DELIVERY","meetingArea":"OTHER","meetingLocation":null,"meetingLocationDetail":"","estimatedDeliveryFee":"3.50","preferredPaymentMode":"interac_etransfer"}'::jsonb`
  try {
    run('initdb', [
      '-D',
      data,
      '-U',
      'preferences_test',
      '--auth=trust',
      '--no-locale',
      '--encoding=UTF8',
    ])
    postgres = spawn(
      bin('postgres'),
      ['-D', data, '-h', '127.0.0.1', '-p', String(port)],
      { env, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] }
    )
    await waitForPostgres(port, postgres)
    sql(`
      create schema auth; create extension pgcrypto;
      create role anon noinherit; create role authenticated noinherit; create role service_role noinherit;
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      create table public.profiles(id uuid primary key);
      insert into public.profiles values('${a}'),('${b}'),('${c}');
      create function public.assert_true(value boolean, label text) returns void language plpgsql as $$begin if value is distinct from true then raise exception '%', label; end if; end$$;
      create function public.assert_reject(statement text, expected text) returns void language plpgsql as $$declare actual text; begin begin execute statement; raise exception 'expected rejection'; exception when others then actual:=sqlstate; if actual<>expected then raise; end if; end; end$$;
    `)
    sql(fs.readFileSync(migration, 'utf8'))
    const asUser = (id, statement) =>
      `select set_config('request.jwt.claim.sub','${id}',false); set role authenticated; ${statement}; reset role;`
    sql(
      asUser(
        a,
        `insert into public.resale_listing_preferences(user_id,preferences) values('${a}',${validMeeting}); select public.assert_true((select preferences=${validMeeting} from public.resale_listing_preferences where user_id='${a}'),'A can insert own Meeting preferences');`
      )
    )
    sql(
      asUser(
        a,
        `insert into public.resale_listing_preferences(user_id,preferences) values('${a}',${validDelivery}) on conflict(user_id) do update set preferences=excluded.preferences; select public.assert_true((select count(*)=1 from public.resale_listing_preferences where user_id='${a}') and exists(select 1 from public.resale_listing_preferences where user_id='${a}' and preferences=${validDelivery}),'A upsert is single-row and updates own preferences');`
      )
    )
    sql(
      asUser(
        b,
        `insert into public.resale_listing_preferences(user_id,preferences) values('${b}',${validMeeting}); select public.assert_true((select count(*)=1 from public.resale_listing_preferences where user_id='${b}'),'B owns an independent preference row');`
      )
    )
    sql(
      asUser(
        a,
        `select public.assert_true((select count(*)=0 from public.resale_listing_preferences where user_id='${b}'),'A cannot read B'); update public.resale_listing_preferences set preferences=${validDelivery} where user_id='${b}'; select public.assert_true((select count(*)=0 from public.resale_listing_preferences where user_id='${b}'),'A update of B is RLS-filtered');`
      )
    )
    sql(
      asUser(
        a,
        `select public.assert_reject($q$insert into public.resale_listing_preferences(user_id,preferences) values('${b}',${validMeeting})$q$,'42501'); select public.assert_reject($q$update public.resale_listing_preferences set user_id='${b}' where user_id='${a}'$q$,'42501'); select public.assert_reject($q$delete from public.resale_listing_preferences where user_id='${a}'$q$,'42501');`
      )
    )
    sql(
      `set role anon; select public.assert_reject($q$select * from public.resale_listing_preferences$q$,'42501'); select public.assert_reject($q$insert into public.resale_listing_preferences(user_id,preferences) values('${c}',${validMeeting})$q$,'42501'); reset role;`
    )
    sql(`
      select public.assert_reject($q$insert into public.resale_listing_preferences(user_id,preferences) values('${c}','{"preferredFulfillment":"DELIVERY","meetingArea":"OTHER","meetingLocation":null,"meetingLocationDetail":"","estimatedDeliveryFee":"0.00","preferredPaymentMode":"in_person"}')$q$,'23514');
      select public.assert_reject($q$insert into public.resale_listing_preferences(user_id,preferences) values('${c}','{"preferredFulfillment":"ON_CAMPUS","meetingArea":"ON_CAMPUS","meetingLocation":{"label":"x","provider":"google","placeId":"abcde"},"meetingLocationDetail":"","estimatedDeliveryFee":"0.00","preferredPaymentMode":"uu_pay"}')$q$,'23514');
      select public.assert_reject($q$insert into public.resale_listing_preferences(user_id,preferences) values('${c}','{"preferredFulfillment":"ON_CAMPUS","meetingArea":"ON_CAMPUS","meetingLocation":{"label":"x","provider":"google","placeId":"${'a'.repeat(
      257
    )}"},"meetingLocationDetail":"","estimatedDeliveryFee":"0.00","preferredPaymentMode":"uu_pay"}')$q$,'23514');
      select public.assert_reject($q$insert into public.resale_listing_preferences(user_id,preferences) values('${c}','{"preferredFulfillment":"ON_CAMPUS","meetingArea":"ON_CAMPUS","meetingLocation":{"label":"x","provider":"google","placeId":"bad!id"},"meetingLocationDetail":"","estimatedDeliveryFee":"0.00","preferredPaymentMode":"uu_pay"}')$q$,'23514');
      select public.assert_reject($q$insert into public.resale_listing_preferences(user_id,preferences) values('${c}','{"preferredFulfillment":"ON_CAMPUS","meetingArea":"ON_CAMPUS","meetingLocation":null,"meetingLocationDetail":"${'x'.repeat(
      101
    )}","estimatedDeliveryFee":"-1","preferredPaymentMode":"uu_pay"}')$q$,'23514');
      select public.assert_reject($q$insert into public.resale_listing_preferences(user_id,preferences) values('${c}','{"preferredFulfillment":"ON_CAMPUS","meetingArea":"ON_CAMPUS","meetingLocation":null,"meetingLocationDetail":"","estimatedDeliveryFee":"1.00","preferredPaymentMode":"uu_pay"}')$q$,'23514');
      select public.assert_reject($q$insert into public.resale_listing_preferences(user_id,preferences) values('${c}','{"preferredFulfillment":"DELIVERY","meetingArea":"OTHER","meetingLocation":null,"meetingLocationDetail":"Leave at door","estimatedDeliveryFee":"3.50","preferredPaymentMode":"uu_pay"}')$q$,'23514');
      select public.assert_reject($q$insert into public.resale_listing_preferences(user_id,preferences) values('${c}','{"preferredFulfillment":"DELIVERY","meetingArea":"OTHER","meetingLocation":{"label":"Library","provider":"google","placeId":"abcdef"},"meetingLocationDetail":"","estimatedDeliveryFee":"3.50","preferredPaymentMode":"uu_pay"}')$q$,'23514');
      select public.assert_reject($q$insert into public.resale_listing_preferences(user_id,preferences) values('${c}','{"preferredFulfillment":"DELIVERY","meetingArea":"OTHER","meetingLocation":null,"meetingLocationDetail":"","estimatedDeliveryFee":"3","preferredPaymentMode":"uu_pay"}')$q$,'23514');
      select public.assert_reject($q$insert into public.resale_listing_preferences(user_id,preferences) values('${c}','{"preferredFulfillment":"DELIVERY","meetingArea":"OTHER","meetingLocation":null,"meetingLocationDetail":"","estimatedDeliveryFee":"90071992547409.92","preferredPaymentMode":"uu_pay"}')$q$,'23514');
      select public.assert_reject($q$insert into public.resale_listing_preferences(user_id,preferences) values('${c}','{"preferredFulfillment":"ON_CAMPUS","meetingArea":"ON_CAMPUS","meetingLocation":{"label":"Library\\n","provider":"google","placeId":"abcdef"},"meetingLocationDetail":"","estimatedDeliveryFee":"0.00","preferredPaymentMode":"uu_pay"}')$q$,'23514');
      select public.assert_reject($q$insert into public.resale_listing_preferences(user_id,preferences) values('${c}','{"preferredFulfillment":"ON_CAMPUS","meetingArea":"ON_CAMPUS","meetingLocation":null,"meetingLocationDetail":"","estimatedDeliveryFee":"0.00","preferredPaymentMode":"uu_pay","extra":true}')$q$,'23514');
    `)
    sql(
      `delete from public.profiles where id='${a}'; select public.assert_true(not exists(select 1 from public.resale_listing_preferences where user_id='${a}'),'profile deletion cascades only its own preferences');`
    )
    console.log(
      'PASS isolated resale preferences: formal CHECK constraints, owner RLS, upsert, no DELETE, and profile cascade'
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
