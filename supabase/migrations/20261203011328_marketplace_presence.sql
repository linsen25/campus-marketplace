-- Minimal marketplace presence: one timestamp per verified user, aggregate admin read only.
begin;
do $fence$
begin
 if md5(replace(pg_get_functiondef('marketplace_private.admin_console_access()'::regprocedure),chr(13),'')) is distinct from '3d2c4581244e216f3e36e63376d9700a'
 or md5(replace(pg_get_functiondef('marketplace_private.is_verified_user()'::regprocedure),chr(13),'')) is distinct from 'e434a270be7f4cd5620697da746bf4b1'
 or md5(replace(pg_get_functiondef('public.marketplace_admin_overview_metrics()'::regprocedure),chr(13),'')) is distinct from 'e952857fd4ecae4072ceb039844d2bd0' then
  raise exception 'Presence baseline changed; review required';
 end if;
end;$fence$;
create table marketplace_private.marketplace_presence (
 user_id uuid primary key references public.profiles(id) on delete cascade,
 last_seen_at timestamptz not null
);
create index marketplace_presence_recent on marketplace_private.marketplace_presence(last_seen_at);
alter table marketplace_private.marketplace_presence enable row level security;
revoke all on marketplace_private.marketplace_presence from public,anon,authenticated,service_role,uu_admin_operator;
create function public.marketplace_presence_heartbeat() returns boolean
language plpgsql security definer set search_path='' as $fn$
declare actor uuid:=auth.uid(); seen timestamptz:=clock_timestamp();
begin
 if actor is null or not exists(select 1 from auth.users u join public.profiles p on p.id=u.id where u.id=actor and u.role='authenticated' and u.email_confirmed_at is not null and coalesce(u.banned_until,'-infinity'::timestamptz)<=seen and p.username is not null and lower(coalesce(u.email,'')) not like '%@admin.uu.invalid') then
  raise exception 'Verified marketplace account required.' using errcode='42501';
 end if;
 insert into marketplace_private.marketplace_presence(user_id,last_seen_at) values(actor,seen)
 on conflict(user_id) do update set last_seen_at=excluded.last_seen_at
 where marketplace_private.marketplace_presence.last_seen_at <= excluded.last_seen_at-interval '45 seconds';
 return true;
end;$fn$;
create function public.marketplace_admin_presence() returns jsonb
language plpgsql stable security definer set search_path='' as $fn$
declare a jsonb:=marketplace_private.admin_console_access(); actor uuid:=auth.uid(); t timestamptz:=statement_timestamp(); n bigint;
begin
 if not (a->>'platform')::boolean or not exists(select 1 from marketplace_private.admin_operator_identities i join auth.users u on u.id=i.auth_id where u.id=actor and u.role='uu_admin_operator') then
  raise exception 'Administrator permission required.' using errcode='42501';
 end if;
 select count(*) into n from marketplace_private.marketplace_presence p join auth.users u on u.id=p.user_id
 where p.last_seen_at>t-interval '150 seconds' and p.last_seen_at<=t and u.role='authenticated' and u.email_confirmed_at is not null and coalesce(u.banned_until,'-infinity'::timestamptz)<=t;
 return jsonb_build_object('viewerId',actor,'asOf',t,'activeUsers',n,'windowSeconds',150);
end;$fn$;
revoke all on function public.marketplace_presence_heartbeat(),public.marketplace_admin_presence() from public,anon,authenticated,service_role,uu_admin_operator;
grant execute on function public.marketplace_presence_heartbeat() to authenticated;
grant execute on function public.marketplace_admin_presence() to uu_admin_operator;
notify pgrst,'reload schema';
commit;
