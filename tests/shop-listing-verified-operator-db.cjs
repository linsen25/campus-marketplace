// Isolated native PostgreSQL contract for the verified Trial Shop RLS bridge.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const net = require('node:net')
const assert = require('node:assert/strict')
const { spawn, spawnSync } = require('node:child_process')

const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith('PG'))
)
const bin = (name) =>
  path.join(
    process.env.PG_BIN || 'C:/pgsql/bin',
    name + (process.platform === 'win32' ? '.exe' : '')
  )

function run(name, args, input, expectSuccess = true) {
  const result = spawnSync(bin(name), args, {
    input,
    env,
    windowsHide: true,
    encoding: 'utf8',
    timeout: 30000,
    maxBuffer: 4 * 1024 * 1024,
  })
  if (expectSuccess)
    assert.equal(result.status, 0, `${name}: ${result.stderr || result.error?.message}`)
  return result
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
      const probe = run(
        'psql',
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
        undefined,
        false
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
    const server = net.createServer()
    server.listen(0, '127.0.0.1', () => {
      const value = server.address().port
      server.close(() => resolve(value))
    })
  })
  const folder = fs.mkdtempSync(
    path.join(os.tmpdir(), 'uu-v1-shop-listing-operator-db-')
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
    const base = ['-X', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose', '-h', '127.0.0.1', '-p', String(port), '-U', 'offers_test', '-d', 'postgres', '-At']
    const sql = (input) => run('psql', base, input).stdout
    const denied = (input) => {
      const result = run('psql', base, input, false)
      assert.notEqual(result.status, 0, 'RLS command must be rejected')
      assert.match(result.stderr, /42501|row-level security/i)
    }

    sql(`
      create role anon;
      create role authenticated;
      create schema auth;
      create schema storage;
      create schema marketplace_private;
      create extension if not exists pgcrypto;
      create table auth.users(id uuid primary key,email_confirmed_at timestamptz);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
      $$;
      create function storage.foldername(name text) returns text[] language sql immutable as $$select string_to_array(name,'/')$$;
      create table public.listings(id uuid primary key,seller_id uuid not null,listing_channel text not null,published_at timestamptz,status text not null default 'available',title text not null default '');
      create table public.listing_images(id uuid primary key default gen_random_uuid(),listing_id uuid not null references public.listings(id),owner_id uuid not null,path text not null,storage_bucket text not null,ready boolean not null default false);
      create table storage.objects(bucket_id text not null,name text not null,primary key(bucket_id,name));
      create table marketplace_private.shop_operator_test(owner_id uuid primary key);
      create function marketplace_private.is_verified_user() returns boolean language sql stable security definer set search_path='' as $$
        select exists(select 1 from auth.users where id=auth.uid() and email_confirmed_at is not null)
      $$;
      create function marketplace_private.is_western_user() returns boolean language sql stable security definer set search_path='' as $$select false$$;
      create function marketplace_private.is_shop_operator(p_owner_id uuid) returns boolean language sql stable security definer set search_path='' as $$
        select exists(select 1 from marketplace_private.shop_operator_test where owner_id=p_owner_id)
      $$;
      alter table public.listings enable row level security;
      alter table public.listing_images enable row level security;
      alter table storage.objects enable row level security;
      grant usage on schema auth,public,storage,marketplace_private to authenticated;
      grant execute on function auth.uid() to authenticated;
      grant select,insert,update,delete on public.listings,public.listing_images,storage.objects to authenticated;

      create policy listings_owner_insert on public.listings for insert to authenticated with check ((select marketplace_private.is_western_user()));
      create policy listings_owner_read on public.listings for select to authenticated using (seller_id=(select auth.uid()));
      create policy listings_owner_update on public.listings for update to authenticated using ((select marketplace_private.is_western_user())) with check ((select marketplace_private.is_western_user()));
      create policy listings_owner_delete on public.listings for delete to authenticated using ((select marketplace_private.is_western_user()));
      create policy images_owner_insert on public.listing_images for insert to authenticated with check ((select marketplace_private.is_western_user()));
      create policy images_owner_read on public.listing_images for select to authenticated using (owner_id=(select auth.uid()));
      create policy images_owner_update on public.listing_images for update to authenticated using ((select marketplace_private.is_western_user())) with check ((select marketplace_private.is_western_user()));
      create policy images_owner_delete on public.listing_images for delete to authenticated using ((select marketplace_private.is_western_user()));
      create policy listing_legacy_insert_guard on storage.objects for insert to anon,authenticated with check (
        (select marketplace_private.is_verified_user()) and exists(
          select 1 from public.listing_images i
          join public.listings l on l.id=i.listing_id
          where i.storage_bucket=storage.objects.bucket_id
            and i.path=storage.objects.name
            and l.listing_channel<>'resale'
        )
      );
      create policy marketplace_storage_insert on storage.objects for insert to authenticated with check ((select marketplace_private.is_western_user()));
      create policy marketplace_storage_owner_delete on storage.objects for delete to authenticated using ((select marketplace_private.is_western_user()));

      insert into auth.users values
        ('11111111-1111-4111-8111-111111111111',clock_timestamp()),
        ('22222222-2222-4222-8222-222222222222',clock_timestamp());
      insert into marketplace_private.shop_operator_test values('11111111-1111-4111-8111-111111111111');
    `)
    sql(fs.readFileSync('supabase/migrations/20261124101100_shop_listing_verified_operator_storage_reconciliation.sql', 'utf8'))
    sql(`
      set role authenticated;
      select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false);
      insert into public.listings(id,seller_id,listing_channel,title) values('31111111-1111-4111-8111-111111111111',auth.uid(),'shop','Trial product');
      insert into public.listing_images(listing_id,owner_id,path,storage_bucket) values('31111111-1111-4111-8111-111111111111',auth.uid(),'11111111-1111-4111-8111-111111111111/41111111-1111-4111-8111-111111111111.webp','listing-images');
      insert into storage.objects(bucket_id,name) values('listing-images','11111111-1111-4111-8111-111111111111/41111111-1111-4111-8111-111111111111.webp');
      update public.listings set title='Updated Trial product' where id='31111111-1111-4111-8111-111111111111';
      reset role;
    `)
    denied(`
      set role authenticated;
      select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',false);
      insert into public.listings(id,seller_id,listing_channel,title) values('32222222-2222-4222-8222-222222222222',auth.uid(),'shop','Unapproved');
    `)
    sql(`
      set role authenticated;
      select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',false);
      insert into public.listings(id,seller_id,listing_channel,title) values('32222222-2222-4222-8222-222222222223',auth.uid(),'resale','Verified resale');
      reset role;
      do $$declare d text; begin
        select string_agg(coalesce(pg_get_expr(polqual,polrelid),'')||coalesce(pg_get_expr(polwithcheck,polrelid),''),' ') into d
          from pg_policy where polname in ('listings_owner_insert','images_owner_insert','marketplace_storage_insert');
        if position('is_western_user' in d)<>0 or position('is_shop_operator' in d)=0 then
          raise exception 'reconciled policies are not operator-scoped';
        end if;
      end;$$;
    `)
    console.log('PASS isolated Shop Listing verified-operator RLS: Trial Shop create/image/storage/update allowed; unapproved Shop denied; Resale remains verified-only.')
  } finally {
    if (postgres && postgres.exitCode === null) postgres.kill()
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
