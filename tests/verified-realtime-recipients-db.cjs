// Isolated PostgreSQL contract for verified-account private Realtime delivery.
// It never contacts a linked Supabase project or production data.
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
    'supabase/migrations/20261129111820_verified_realtime_recipient_reconciliation.sql'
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
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'uu-realtime-verified-'))
  const data = path.join(folder, 'data')
  const buyer = '11111111-1111-4111-8111-111111111111'
  const seller = '22222222-2222-4222-8222-222222222222'
  const unverified = '33333333-3333-4333-8333-333333333333'
  const conversation = '44444444-4444-4444-8444-444444444444'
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
    'realtime_test',
    '-d',
    'postgres',
  ]
  let started = false
  try {
    run('initdb', [
      '-D',
      data,
      '-U',
      'realtime_test',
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
      `-h 127.0.0.1 -p ${port}`,
      '-w',
      'start',
    ])
    started = true
    const sql = (source) => run('psql', args, source)
    sql(`
      create role anon; create role authenticated;
      create schema auth; create schema realtime; create schema marketplace_private;
      create table auth.users(id uuid primary key, email text not null, email_confirmed_at timestamptz);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid
      $$;
      create function auth.role() returns text language sql stable as $$
        select coalesce(nullif(current_setting('request.jwt.claim.role', true),''),'anon')
      $$;
      create function marketplace_private.is_verified_user() returns boolean language sql stable security definer set search_path='' as $$
        select exists(select 1 from auth.users where id=auth.uid() and email_confirmed_at is not null)
      $$;
      create table public.conversations(
        id uuid primary key, buyer_id uuid not null, seller_id uuid not null,
        listing_id uuid, last_message_sequence integer default 0, last_message_at timestamptz
      );
      create table public.messages(id bigserial primary key, conversation_id uuid not null references public.conversations(id));
      create table realtime.messages(id bigserial primary key, extension text not null, topic text not null, event text not null, payload jsonb not null);
      alter table realtime.messages enable row level security;
      grant select on realtime.messages to authenticated;
      create function realtime.topic() returns text language sql stable as $$
        select current_setting('realtime.topic', true)
      $$;
      create function realtime.send(payload jsonb, event text, topic text, private boolean)
      returns void language plpgsql security definer set search_path='' as $$
      begin insert into realtime.messages(extension,topic,event,payload) values('broadcast',topic,event,payload); end; $$;
      insert into auth.users values
        ('${buyer}','buyer@gmail.com',clock_timestamp()),
        ('${seller}','seller@uwo.ca',clock_timestamp()),
        ('${unverified}','unverified@gmail.com',null);
      insert into public.conversations(id,buyer_id,seller_id) values('${conversation}','${buyer}','${seller}');
    `)
    sql(migration)
    sql(`
      create trigger message_realtime after insert on public.messages
        for each row execute function marketplace_private.notify_message_realtime();
      insert into public.messages(conversation_id) values('${conversation}');
      select count(*) from realtime.messages;
    `)
    assert.equal(sql('select count(*) from realtime.messages;'), '2')
    assert.equal(
      sql(`select count(*) from realtime.messages where topic='marketplace:messages:${buyer}';`),
      '1'
    )
    assert.equal(
      sql(`select count(*) from realtime.messages where topic='marketplace:messages:${seller}';`),
      '1'
    )
    assert.equal(
      sql(`select count(*) from realtime.messages where topic='marketplace:messages:${unverified}';`),
      '0'
    )
    const asUser = (id, topic) =>
      sql(`set role authenticated;
        select set_config('request.jwt.claim.role','authenticated',false);
        select set_config('request.jwt.claim.sub','${id}',false);
        select set_config('realtime.topic','${topic}',false);
        select count(*) from realtime.messages;
        reset role;`)
        .split(/\r?\n/)
        .filter(Boolean)
        .at(-2)
    assert.equal(asUser(buyer, `marketplace:messages:${buyer}`), '1')
    assert.equal(asUser(buyer, `marketplace:messages:${seller}`), '0')
    assert.equal(asUser(unverified, `marketplace:messages:${unverified}`), '0')
    sql(`select marketplace_private.notify_order_history('${conversation}'::uuid);`)
    assert.equal(sql('select count(*) from realtime.messages;'), '4')
    console.log('PASS verified private Realtime recipients and per-topic RLS fence')
  } finally {
    if (started)
      spawnSync(bin('pg_ctl'), ['-D', data, '-m', 'immediate', '-w', 'stop'], {
        stdio: 'ignore',
        windowsHide: true,
        env,
      })
    fs.rmSync(folder, { recursive: true, force: true })
  }
}
main().catch((error) => {
  console.error(error.stack || error.message)
  process.exitCode = 1
})
