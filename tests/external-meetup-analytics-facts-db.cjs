// Isolated PostgreSQL contract for External Meetup sales in Shop Analysis.
// It creates a disposable loopback cluster and never uses Supabase credentials.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const root = path.resolve(__dirname, '..')
const migration = fs.readFileSync(
  path.join(
    root,
    'supabase/migrations/20261129112226_external_meetup_analytics_fact_compatibility.sql'
  ),
  'utf8'
)
const bin = (name) =>
  path.join(
    process.env.PG_BIN || 'C:/pgsql/bin',
    `${name}${process.platform === 'win32' ? '.exe' : ''}`
  )
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith('PG'))
)
function run(name, args, input) {
  const result = spawnSync(bin(name), args, {
    input,
    encoding: 'utf8',
    env,
    windowsHide: true,
    timeout: 30000,
  })
  assert.equal(result.status, 0, result.stderr || result.error?.message)
  return (result.stdout || '').trim()
}
async function freePort() {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => resolve(address.port))
    })
  })
}

async function main() {
  const port = await freePort()
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'uu-external-analysis-'))
  const data = path.join(folder, 'data')
  const seller = '11111111-1111-4111-8111-111111111111'
  const valid = '22222222-2222-4222-8222-222222222222'
  const forged = '33333333-3333-4333-8333-333333333333'
  const legacy = '44444444-4444-4444-8444-444444444444'
  const now = '2026-11-29T12:00:00Z'
  const args = [
    '-X', '-v', 'ON_ERROR_STOP=1', '-At', '-h', '127.0.0.1', '-p', String(port),
    '-U', 'analysis_test', '-d', 'postgres',
  ]
  let started = false
  try {
    run('initdb', ['-D', data, '-U', 'analysis_test', '--auth=trust', '--no-locale', '--encoding=UTF8'])
    run('pg_ctl', ['-D', data, '-l', path.join(folder, 'postgres.log'), '-o', `-h 127.0.0.1 -p ${port}`, '-w', 'start'])
    started = true
    const sql = (source) => run('psql', args, source)
    sql(`
      create schema marketplace_private;
      create table public.orders(
        id uuid primary key, listing_origin_id uuid, seller_origin_id uuid, seller_id uuid,
        listing_snapshot jsonb not null, terms_snapshot jsonb not null,
        reservation_ended_at timestamptz, lifecycle_status text not null,
        payment_status text not null, order_protocol_version integer not null
      );
      create table public.transaction_events(order_id uuid, event_type text, created_at timestamptz);
      create table marketplace_private.external_exchanges(order_id uuid primary key, buyer_confirmed_at timestamptz, seller_confirmed_at timestamptz, disputed_at timestamptz);
      create table marketplace_private.handoff_authorizations(order_id uuid primary key, redeemed_at timestamptz, verified_by uuid, verification_command uuid);
      create table marketplace_private.order_protection(order_id uuid primary key, completed_at timestamptz);
      create function marketplace_private.payment_mode(value jsonb) returns text language sql immutable as $$select value->>'payment_mode'$$;
      create function marketplace_private.completed_order_facts(uuid,timestamptz,timestamptz)
      returns table(order_id uuid,listing_origin_id uuid,seller_origin_id uuid,listing_channel text,shop_origin_id uuid,completed_at timestamptz,payment_mode text,payment_status text,currency text,unit_cost_cents bigint,sale_eligible boolean)
      language sql stable as $$select null::uuid,null::uuid,null::uuid,null::text,null::uuid,null::timestamptz,null::text,null::text,null::text,null::bigint,false$$;
      insert into public.orders values
        ('${valid}','00000000-0000-4000-8000-000000000001','${seller}','${seller}','{"listingChannel":"shop","currency":"CAD"}','{"terms":{"payment_mode":"external","fulfillment":"on_campus"}}','${now}','completed','pending',2),
        ('${forged}','00000000-0000-4000-8000-000000000002','${seller}','${seller}','{"listingChannel":"shop","currency":"CAD"}','{"terms":{"payment_mode":"external","fulfillment":"on_campus"}}','${now}','completed','pending',2),
        ('${legacy}','00000000-0000-4000-8000-000000000003','${seller}','${seller}','{"listingChannel":"shop","currency":"CAD"}','{"terms":{"payment_mode":"external","fulfillment":"on_campus"}}','${now}','completed','pending',2);
      insert into public.transaction_events values
        ('${valid}','order_completed','${now}'),('${forged}','order_completed','${now}'),('${legacy}','order_completed','${now}');
      insert into marketplace_private.handoff_authorizations values
        ('${valid}','${now}','${seller}','55555555-5555-4555-8555-555555555555'),
        ('${forged}','${now}','66666666-6666-4666-8666-666666666666','77777777-7777-4777-8777-777777777777');
      insert into marketplace_private.external_exchanges values('${legacy}','2026-11-29T11:00:00Z','2026-11-29T11:30:00Z',null);
    `)
    sql(migration)
    const facts = sql(`select order_id || ':' || sale_eligible from marketplace_private.completed_order_facts('${seller}','2026-11-29T00:00:00Z','2026-11-30T00:00:00Z') order by order_id;`).split(/\r?\n/)
    assert.deepEqual(facts, [`${valid}:t`, `${forged}:f`, `${legacy}:t`].sort())
    sql(`update marketplace_private.external_exchanges set disputed_at='${now}' where order_id='${legacy}';`)
    assert.equal(sql(`select sale_eligible from marketplace_private.completed_order_facts('${seller}','2026-11-29T00:00:00Z','2026-11-30T00:00:00Z') where order_id='${legacy}';`), 'f')
    console.log('PASS External QR/code completion and legacy external confirmation are counted; forged and disputed facts are excluded')
  } finally {
    if (started)
      spawnSync(bin('pg_ctl'), ['-D', data, '-m', 'immediate', '-w', 'stop'], { stdio: 'ignore', windowsHide: true, env })
    fs.rmSync(folder, { recursive: true, force: true })
  }
}
main().catch((error) => {
  console.error(error.stack || error.message)
  process.exitCode = 1
})
