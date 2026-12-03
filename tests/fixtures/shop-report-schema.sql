create schema auth;
create schema marketplace_private;
create role anon noinherit;
create role authenticated noinherit;
create role service_role noinherit;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table auth.users(id uuid primary key,email_confirmed_at timestamptz);
create table public.shops(id uuid primary key,owner_id uuid not null,name text not null,eligible boolean not null);
create function marketplace_private.is_verified_user() returns boolean language sql stable security definer set search_path='' as $$select exists(select 1 from auth.users where id=auth.uid() and email_confirmed_at is not null)$$;
create function marketplace_private.public_shop_eligibility(p_owner uuid) returns jsonb language sql stable security definer set search_path='' as $$select case when exists(select 1 from public.shops where owner_id=p_owner and eligible) then '{}'::jsonb end$$;
-- Fixture identities only. No production data or credentials.
insert into auth.users select ('10000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,case when i=4 then null else now() end from generate_series(1,15) i;
insert into public.shops select ('20000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,('10000000-0000-4000-8000-'||lpad((i+1)::text,12,'0'))::uuid,'Fixture shop '||i,i<>8 from generate_series(1,8) i;
