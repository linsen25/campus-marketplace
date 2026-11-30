// Isolated native PostgreSQL contract for owner-scoped Shop Tags. No Supabase
// project, env file, or persistent test record is touched.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const root = path.resolve(__dirname, '..')
const bin = (name) =>
  path.join(process.env.PG_BIN || 'C:/pgsql/bin', `${name}.exe`)
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith('PG'))
)
const run = (name, args, input) => {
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
  return result.stdout
}
const freePort = () =>
  new Promise((resolve) => {
    const server = net.createServer()
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => resolve(address.port))
    })
  })

async function main() {
  const port = await freePort()
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'uu-shop-tags-db-'))
  const data = path.join(folder, 'data')
  let started = false
  const args = [
    '-X',
    '-v',
    'ON_ERROR_STOP=1',
    '-Atq',
    '-h',
    '127.0.0.1',
    '-p',
    String(port),
    '-U',
    'shop_tags',
    '-d',
    'postgres',
  ]
  try {
    run('initdb', [
      '-D',
      data,
      '-U',
      'shop_tags',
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
      'start',
    ])
    started = true
    const sql = (source) => run('psql', args, source)
    const owner = '10000000-0000-4000-8000-000000000001'
    const other = '20000000-0000-4000-8000-000000000002'
    const shop = '30000000-0000-4000-8000-000000000003'
    sql(`
      create schema auth; create schema marketplace_private;
      create role anon noinherit; create role authenticated noinherit;
      grant usage on schema marketplace_private to authenticated;
      grant usage on schema auth to authenticated;
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid$$;
      create table auth.users(id uuid primary key, email_confirmed_at timestamptz);
      create table public.profiles(id uuid primary key, username text, avatar_path text);
      create table public.shops(id uuid primary key, owner_id uuid unique not null references public.profiles(id), name text not null, category text not null, description text not null, about text, logo_path text, created_at timestamptz not null default clock_timestamp(), updated_at timestamptz not null default clock_timestamp());
      create table public.listings(id uuid primary key, seller_id uuid, listing_channel text, published_at timestamptz, status text, archived_at timestamptz, created_at timestamptz not null default clock_timestamp());
      create table public.listing_images(id uuid primary key, listing_id uuid, owner_id uuid, ready boolean, slot int);
      create function marketplace_private.public_shop_eligibility(uuid) returns jsonb language sql stable as $$select '{"badgeTier":"pro"}'::jsonb$$;
      insert into public.profiles values ('${owner}', 'tag-owner', null), ('${other}', 'other-owner', null);
      insert into auth.users values ('${owner}', clock_timestamp()), ('${other}', clock_timestamp());
      insert into public.shops(id, owner_id, name, category, description, about, logo_path) values ('${shop}', '${owner}', 'Tag Shop', 'Electronics', 'Test', 'Original Shop Story', '${owner}/11111111-1111-4111-8111-111111111111.webp');
      alter table public.shops enable row level security;
      create policy shop_owner_update on public.shops for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());
      create policy shop_owner_read on public.shops for select to authenticated using (owner_id = auth.uid());
      grant select, update on public.shops to authenticated;
    `)
    sql(
      fs.readFileSync(
        path.join(
          root,
          'supabase/migrations/20261127045811_shop_tags_profile_projection.sql'
        ),
        'utf8'
      )
    )
    const asOwner = `do $$ begin perform set_config('request.jwt.claim.sub','${owner}',false); end $$; set role authenticated;`
    const asOther = `do $$ begin perform set_config('request.jwt.claim.sub','${other}',false); end $$; set role authenticated;`
    sql(
      `${asOwner} update public.shops set tags=array[' Fast   shipping ', '学生-owned', '😀'] where id='${shop}';`
    )
    assert.equal(
      sql(
        `select array_to_string(tags, '|') from public.shops where id='${shop}'`
      ).trim(),
      'Fast shipping|学生-owned|😀'
    )
    assert.equal(
      sql(
        `select about || '|' || logo_path from public.shops where id='${shop}'`
      ).trim(),
      `Original Shop Story|${owner}/11111111-1111-4111-8111-111111111111.webp`,
      'tag normalization must not alter existing Shop About or private Logo path'
    )
    sql(`${asOwner}
      do $$ begin
        begin
          update public.shops set tags=array['Fast shipping','fast shipping'] where id='${shop}';
          raise exception 'expected duplicate rejection';
        exception when check_violation then null;
        end;
      end $$;
      do $$ begin
        begin
          update public.shops set tags=array['one','two','three','four'] where id='${shop}';
          raise exception 'expected count rejection';
        exception when check_violation then null;
        end;
      end $$;
      do $$ begin
        begin
          update public.shops set tags=array['123456789012345678901'] where id='${shop}';
          raise exception 'expected length rejection';
        exception when check_violation then null;
        end;
      end $$;`)
    assert.equal(
      sql(
        `${asOther} select count(*) from public.shops where id='${shop}';`
      ).trim(),
      '0',
      'other owner cannot read the private owner row through RLS'
    )
    sql(
      `${asOther} update public.shops set tags=array['Other'] where id='${shop}';`
    )
    assert.equal(
      sql(
        `select array_to_string(tags, '|') from public.shops where id='${shop}'`
      ).trim(),
      'Fast shipping|学生-owned|😀',
      'other owner cannot update tags'
    )
    const publicResult = sql(
      `select marketplace_private.public_shop_profile(s)::text from public.shops s where s.id='${shop}';`
    )
    assert.match(
      publicResult,
      /"tags": \["Fast shipping", "学生-owned", "😀"\]/
    )
    assert.match(publicResult, /"about": "Original Shop Story"/)
    assert.equal(
      sql(
        `select has_function_privilege('authenticated', 'marketplace_private.normalize_shop_tags(text[])', 'execute')::text || '|' || has_function_privilege('authenticated', 'marketplace_private.shop_tags_valid(text[])', 'execute')::text`
      ).trim(),
      'true|true',
      'authenticated can execute only the pure text-array helpers needed by invoker trigger/check'
    )
    assert.equal(
      sql(
        `select has_function_privilege('anon', 'marketplace_private.normalize_shop_tags(text[])', 'execute')::text || '|' || has_function_privilege('anon', 'marketplace_private.shop_tags_valid(text[])', 'execute')::text || '|' || has_function_privilege('authenticated', 'marketplace_private.normalize_shop_tags_before_write()', 'execute')::text || '|' || has_schema_privilege('anon', 'marketplace_private', 'usage')::text`
      ).trim(),
      'false|false|false|false',
      'anonymous helpers and direct trigger execution remain denied'
    )
    assert.match(
      sql(`${asOwner} select marketplace_private.normalize_shop_tags(array['  Fast   shipping '])::text;`),
      /Fast shipping/
    )
  } finally {
    if (started) run('pg_ctl', ['-D', data, 'stop', '-m', 'immediate'])
    fs.rmSync(folder, { recursive: true, force: true })
  }
  console.log(
    'PASS Shop Tags database normalization and case-insensitive constraint'
  )
}

main().catch((error) => {
  console.error(error.stack || error.message)
  process.exitCode = 1
})
