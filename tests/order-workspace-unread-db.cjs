// Isolated PostgreSQL contract for Orders Buying/Selling unread cursors.
// It never connects to a linked Supabase project or production data.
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
    'supabase/migrations/20261128110000_order_workspace_unread_badges.sql'
  ),
  'utf8'
)
const bin = (name) =>
  path.join(
    process.env.PG_BIN || 'C:/pgsql/bin',
    `${name}${process.platform === 'win32' ? '.exe' : ''}`
  )
const environment = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith('PG'))
)
function run(name, args, input) {
  const result = spawnSync(bin(name), args, {
    input,
    encoding: 'utf8',
    env: environment,
    windowsHide: true,
    timeout: 30000,
    ...(name === 'pg_ctl' ? { stdio: 'ignore' } : {}),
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
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'uu-order-unread-'))
  const data = path.join(folder, 'data')
  const buyer = '11111111-1111-4111-8111-111111111111'
  const seller = '22222222-2222-4222-8222-222222222222'
  const other = '33333333-3333-4333-8333-333333333333'
  const purchaseOrder = '44444444-4444-4444-8444-444444444444'
  const salesOrder = '55555555-5555-4555-8555-555555555555'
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
    'order_unread',
    '-d',
    'postgres',
  ]
  let started = false
  try {
    run('initdb', [
      '-D',
      data,
      '-U',
      'order_unread',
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
    const value = (source) => sql(source).split(/\r?\n/).at(-1)
    const as = (id) =>
      `select set_config('request.jwt.claim.sub','${id}',false);`
    sql(`
      create schema auth; create schema marketplace_private;
      create role anon; create role authenticated; create role service_role bypassrls;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create function marketplace_private.is_verified_user() returns boolean
      language sql stable as $$select auth.uid() is not null$$;
      create table public.profiles(id uuid primary key);
      create table public.orders(id uuid primary key,buyer_id uuid not null,seller_id uuid not null);
      create table public.notifications(
        id uuid primary key,
        recipient_user_id uuid not null references public.profiles(id),
        read_at timestamptz,
        created_at timestamptz not null,
        destination jsonb not null
      );
      insert into public.profiles values ('${buyer}'),('${seller}'),('${other}');
      insert into public.orders values
        ('${purchaseOrder}','${buyer}','${seller}'),
        ('${salesOrder}','${other}','${buyer}');
    `)
    sql(migration)
    sql(`
      -- Pre-launch history must never appear as a new badge after deployment.
      insert into public.notifications values
        ('66666666-6666-4666-8666-666666666666','${buyer}',null,
         (select started_at - interval '1 second' from marketplace_private.order_workspace_unread_launch),
         jsonb_build_object('section','orders','orderId','${purchaseOrder}'));
      -- New buyer and seller workspaces, one malformed id, and one foreign row.
      insert into public.notifications values
        ('77777777-7777-4777-8777-777777777777','${buyer}',null,clock_timestamp(),
         jsonb_build_object('section','orders','orderId','${purchaseOrder}')),
        ('88888888-8888-4888-8888-888888888888','${buyer}',null,clock_timestamp(),
         jsonb_build_object('section','orders','orderId','${salesOrder}')),
        ('99999999-9999-4999-8999-999999999999','${buyer}',null,clock_timestamp(),
         jsonb_build_object('section','orders','orderId','not-a-uuid')),
        ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','${other}',null,clock_timestamp(),
         jsonb_build_object('section','orders','orderId','${purchaseOrder}'));
    `)
    assert.deepEqual(
      JSON.parse(
        value(
          `${as(
            buyer
          )} select public.marketplace_order_workspace_unread()::text;`
        )
      ),
      { purchases: 1, sales: 1 },
      'only recipient-owned post-launch orders are bucketed'
    )
    assert.deepEqual(
      JSON.parse(
        value(
          `${as(
            seller
          )} select public.marketplace_order_workspace_unread()::text;`
        )
      ),
      { purchases: 0, sales: 0 },
      'the seller does not receive a buyer-recipient notification'
    )
    assert.deepEqual(
      JSON.parse(
        value(
          `${as(
            buyer
          )} select public.marketplace_mark_order_workspace_read('purchases')::text;`
        )
      ),
      { purchases: 0, sales: 1 },
      'Buying acknowledgement never clears Selling'
    )
    assert.equal(
      value(
        `select count(*) from public.notifications where id='77777777-7777-4777-8777-777777777777' and read_at is null;`
      ),
      '1',
      'Orders cursor leaves Notification Center read state intact'
    )
    sql(
      `update public.notifications set read_at=clock_timestamp() where id='88888888-8888-4888-8888-888888888888';`
    )
    assert.deepEqual(
      JSON.parse(
        value(
          `${as(
            buyer
          )} select public.marketplace_order_workspace_unread()::text;`
        )
      ),
      { purchases: 0, sales: 0 },
      'notification inbox reads also remove the order badge'
    )
    assert.throws(
      () =>
        sql(
          `${as(
            buyer
          )} select public.marketplace_mark_order_workspace_read('other');`
        ),
      /Invalid Orders workspace/
    )
    assert.throws(
      () =>
        sql(
          `select set_config('request.jwt.claim.sub','',false); select public.marketplace_order_workspace_unread();`
        ),
      /Verified account required/
    )
  } finally {
    if (started) run('pg_ctl', ['-D', data, 'stop', '-m', 'immediate'])
    fs.rmSync(folder, { recursive: true, force: true })
  }
  console.log(
    'PASS order workspace unread: launch boundary, role isolation, independent Buying/Selling reads, malformed destination safety, and verified access'
  )
}

main().catch((error) => {
  console.error(error.stack || error.message)
  process.exitCode = 1
})
