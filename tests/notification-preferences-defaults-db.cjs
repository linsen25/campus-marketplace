const assert = require('node:assert/strict')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const root = path.resolve(__dirname, '..')
const bin = (name) =>
  path.join(
    process.env.PG_BIN || 'C:/pgsql/bin',
    name + (process.platform === 'win32' ? '.exe' : '')
  )
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith('PG'))
)

function invoke(name, args, input) {
  return spawnSync(bin(name), args, {
    input,
    env,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30000,
    maxBuffer: 4 * 1024 * 1024,
  })
}

function run(name, args, input) {
  const result = invoke(name, args, input)
  assert.equal(
    result.status,
    0,
    `${name}: ${result.stderr || result.error?.message}`
  )
  return result.stdout
}

async function reservePort() {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port
      server.close(() => resolve(port))
    })
  })
}

async function main() {
  if (!fs.existsSync(bin('initdb')) || !fs.existsSync(bin('pg_ctl'))) {
    console.log('BLOCKED notification defaults DB test: local PostgreSQL binaries unavailable')
    return
  }
  const port = await reservePort()
  const folder = fs.mkdtempSync(
    path.join(os.tmpdir(), 'uu-notification-defaults-')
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
    'notification_test',
    '-d',
    'postgres',
  ]
  let started = false
  try {
    run('initdb', [
      '-D',
      data,
      '-U',
      'notification_test',
      '--auth=trust',
      '--no-locale',
      '--encoding=UTF8',
    ])
    const start = invoke('pg_ctl', [
      '-D',
      data,
      '-l',
      path.join(folder, 'postgres.log'),
      '-o',
      `-h 127.0.0.1 -p ${port}`,
      'start',
    ])
    if (start.status !== 0) {
      const reason = (start.stderr || start.error?.message || 'unknown error')
        .trim()
        .split(/\r?\n/)[0]
      console.log(`BLOCKED notification defaults DB test: pg_ctl unavailable (${reason})`)
      return
    }
    started = true
    const sql = (text) => run('psql', args, text)
    sql(`
      create schema auth;
      create schema marketplace_private;
      create schema realtime;
      create role anon noinherit;
      create role authenticated noinherit;
      create role service_role noinherit;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create function marketplace_private.is_verified_user() returns boolean
      language sql stable security definer set search_path='' as $$
        select auth.uid() is not null
      $$;
      create function realtime.send(jsonb, text, text, boolean) returns void
      language plpgsql as $$ begin end $$;
      create table public.profiles(id uuid primary key);
      create table public.notification_preferences(
        user_id uuid primary key references public.profiles(id) on delete cascade,
        in_app_notifications boolean not null default true,
        notification_sounds boolean not null default false,
        email_notifications boolean not null default true
      );
      create table public.notifications(id uuid primary key, recipient_user_id uuid not null);
      create table marketplace_private.notification_deliveries(
        id uuid primary key,
        notification_id uuid not null,
        status text not null,
        last_error_code text,
        lease_id uuid,
        lease_until timestamptz
      );
      alter table public.notification_preferences enable row level security;
      create policy notification_preferences_own on public.notification_preferences
        for select to authenticated
        using(user_id=(select auth.uid()) and (select marketplace_private.is_verified_user()));
      revoke all on public.notification_preferences from public, anon, authenticated, service_role;
      grant select on public.notification_preferences to authenticated;
      grant usage on schema auth, public to anon, authenticated, service_role;
      insert into public.profiles values
        ('10000000-0000-4000-8000-000000000001'),
        ('20000000-0000-4000-8000-000000000002'),
        ('30000000-0000-4000-8000-000000000003');
      insert into public.notification_preferences(
        user_id, in_app_notifications, notification_sounds, email_notifications
      ) values ('10000000-0000-4000-8000-000000000001', false, false, true);
    `)
    sql(
      fs.readFileSync(
        path.join(
          root,
          'supabase/migrations/20261122000000_notification_sounds_default_on.sql'
        ),
        'utf8'
      )
    )
    sql(`
      create function public.np_assert(ok boolean, label text) returns void
      language plpgsql as $$
      begin
        if ok is distinct from true then raise exception 'notification defaults: %', label; end if;
      end $$;
      create function public.np_reject(statement text, expected text) returns void
      language plpgsql as $$
      begin
        begin execute statement;
        exception when others then
          if sqlstate = expected then return; end if;
          raise;
        end;
        raise exception 'unexpected success: %', statement;
      end $$;
      select public.np_assert(
        (select notification_sounds is false from public.notification_preferences
          where user_id='10000000-0000-4000-8000-000000000001'),
        'existing explicit sound opt-out remains false'
      );
      select public.np_assert(
        (select column_default like '%true%' from information_schema.columns
          where table_schema='public' and table_name='notification_preferences'
            and column_name='notification_sounds'),
        'new-row database default is true'
      );

      select set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000002',false);
      set role authenticated;
      select public.np_assert(
        public.marketplace_notification_preferences()=
          '{"inApp":true,"sounds":true,"email":true}'::jsonb,
        'no-row GET enables sounds'
      );
      select public.marketplace_set_notification_preference('email',false);
      select public.np_assert(
        public.marketplace_notification_preferences()=
          '{"inApp":true,"sounds":true,"email":false}'::jsonb,
        'first email save initializes sounds true'
      );
      reset role;

      select set_config('request.jwt.claim.sub','30000000-0000-4000-8000-000000000003',false);
      set role authenticated;
      select public.marketplace_set_notification_preference('inApp',false);
      select public.np_assert(
        public.marketplace_notification_preferences()=
          '{"inApp":false,"sounds":true,"email":true}'::jsonb,
        'first in-app save initializes sounds true'
      );
      select public.marketplace_set_notification_preference('sounds',false);
      select public.np_assert(
        public.marketplace_notification_preferences()=
          '{"inApp":false,"sounds":false,"email":true}'::jsonb,
        'explicit sound opt-out persists'
      );
      select public.marketplace_set_notification_preference('email',false);
      select public.np_assert(
        public.marketplace_notification_preferences()=
          '{"inApp":false,"sounds":false,"email":false}'::jsonb,
        'later preference writes preserve sound opt-out'
      );
      select public.np_assert(
        (select count(*)=1 from public.notification_preferences),
        'RLS exposes only the caller row'
      );
      select public.np_reject(
        'update public.notification_preferences set notification_sounds=true', '42501'
      );
      reset role;

      select set_config('request.jwt.claim.sub','',false);
      set role anon;
      select public.np_reject(
        'select public.marketplace_notification_preferences()', '42501'
      );
      select public.np_reject(
        'select public.marketplace_set_notification_preference(''sounds'',true)', '42501'
      );
      reset role;

      select public.np_assert(
        (select not has_function_privilege('anon',
          'public.marketplace_notification_preferences()'::regprocedure,'execute')
          and has_function_privilege('authenticated',
          'public.marketplace_notification_preferences()'::regprocedure,'execute')
          and not has_function_privilege('service_role',
          'public.marketplace_notification_preferences()'::regprocedure,'execute')),
        'GET execute grant remains authenticated-only'
      );
      select public.np_assert(
        (select prosecdef and coalesce(array_to_string(proconfig,','),'')='search_path=""'
          from pg_proc where oid='public.marketplace_set_notification_preference(text,boolean)'::regprocedure),
        'setter remains hardened SECURITY DEFINER'
      );
      select 'PASS isolated notification defaults: default-on new records, preserved opt-outs, verified RPC boundary, and private direct-write denial' as result;
    `)
  } finally {
    if (started) run('pg_ctl', ['-D', data, '-m', 'immediate', 'stop'])
    const resolved = path.resolve(folder)
    assert(resolved.startsWith(path.resolve(os.tmpdir())))
    fs.rmSync(resolved, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
