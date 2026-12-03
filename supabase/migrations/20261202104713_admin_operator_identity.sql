-- Separate Admin credentials via Supabase Auth, no public marketplace profile.
-- Role is deliberately NOT a member of authenticated, anon or service_role.
begin;
do $fence$
begin
 if md5(replace(pg_get_functiondef('marketplace_private.create_profile()'::regprocedure),chr(13),'')) is distinct from 'a41f207f1da92ea90b4f8b784b5c0abd' then raise exception 'Admin identity profile baseline mismatch'; end if;
 if exists(select 1 from marketplace_private.admin_members) or exists(select 1 from marketplace_private.content_report_moderators) then raise exception 'Existing administrator grants require explicit migration review'; end if;
 if exists(select 1 from auth.users where lower(coalesce(email,'')) like '%@admin.uu.invalid') then raise exception 'Reserved admin email namespace already in use'; end if;
 if exists(select 1 from pg_roles where rolname='uu_admin_operator') then raise exception 'Admin operator role already exists'; end if;
end;$fence$;
create role uu_admin_operator nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
grant uu_admin_operator to authenticator;
grant usage on schema public to uu_admin_operator;
create table marketplace_private.admin_operator_identities (
 username text primary key check(username ~ '^[a-z0-9_]{3,32}$'),
 auth_id uuid not null unique default gen_random_uuid(),
 prepared_at timestamptz not null default clock_timestamp()
);
alter table marketplace_private.admin_operator_identities enable row level security;
revoke all on marketplace_private.admin_operator_identities from public,anon,authenticated,service_role,uu_admin_operator;
create or replace function marketplace_private.create_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
declare chosen text; ticket text;
begin
  -- Auth admin creation sets role/app_metadata after INSERT. Match the reserved UUID, not user-controlled metadata.
  if lower(coalesce(new.email,'')) like '%@admin.uu.invalid' then
    if exists(select 1 from marketplace_private.admin_operator_identities i where i.auth_id=new.id and i.username||'@admin.uu.invalid'=lower(new.email)) then
      return new;
    end if;
    raise exception 'Reserved administrator identity.' using errcode='42501';
  end if;
  chosen := new.raw_user_meta_data->>'username';
  if chosen is null then raise exception 'Username is required.' using errcode = '23514'; end if;
  insert into public.profiles(id, display_name, username) values (new.id, chosen, chosen);
  ticket := new.raw_user_meta_data->>'pending_signup_ticket';
  if new.email_confirmed_at is null and ticket ~ '^[0-9a-f]{64}$' then
    insert into marketplace_private.pending_signup_controls(user_id, ticket_hash)
      values (new.id, encode(sha256(convert_to(ticket, 'UTF8')), 'hex'));
  end if;
  -- Plaintext capability never remains in persisted Auth metadata.
  if new.raw_user_meta_data ? 'pending_signup_ticket' then
    update auth.users set raw_user_meta_data = raw_user_meta_data - 'pending_signup_ticket' where id = new.id;
  end if;
  return new;
end; $$;

-- Only service-side provisioning can reserve an Auth identity. No password is stored here.
create function public.marketplace_prepare_admin_operator(p_username text) returns jsonb
language plpgsql security definer set search_path='' as $fn$
declare uid uuid; existing auth.users; email_address text;
begin
 if p_username is null or p_username !~ '^[a-z0-9_]{3,32}$' then raise exception 'Invalid administrator username.' using errcode='23514'; end if;
 email_address:=p_username||'@admin.uu.invalid';
 perform pg_advisory_xact_lock(hashtextextended('uu-admin-operator:'||p_username,0));
 select auth_id into uid from marketplace_private.admin_operator_identities where username=p_username;
 select * into existing from auth.users where lower(email)=email_address;
 if found and (uid is null or existing.id<>uid or existing.role is distinct from 'uu_admin_operator' or existing.email_confirmed_at is null or exists(select 1 from public.profiles where id=existing.id)) then raise exception 'Administrator identity conflict.' using errcode='42501'; end if;
 if uid is null then insert into marketplace_private.admin_operator_identities(username) values(p_username) returning auth_id into uid; end if;
 return jsonb_build_object('id',uid,'email',email_address,'created',existing.id is not null);
end;$fn$;
create function public.marketplace_activate_admin_operator(p_username text,p_auth_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $fn$
begin
 if not exists(select 1 from marketplace_private.admin_operator_identities i join auth.users u on u.id=i.auth_id where i.username=p_username and u.id=p_auth_id and u.role='uu_admin_operator' and u.email_confirmed_at is not null and lower(u.email)=i.username||'@admin.uu.invalid') or exists(select 1 from public.profiles where id=p_auth_id) then raise exception 'Administrator identity not verified.' using errcode='42501'; end if;
 insert into marketplace_private.admin_members(user_id,role) values(p_auth_id,'administrator') on conflict(user_id) do nothing;
 if not exists(select 1 from marketplace_private.admin_members where user_id=p_auth_id and role='administrator') then raise exception 'Existing grant differs.' using errcode='42501'; end if;
 insert into marketplace_private.content_report_moderators(user_id) values(p_auth_id) on conflict(user_id) do nothing;
 return jsonb_build_object('actor',p_auth_id,'username',p_username,'activated',true);
end;$fn$;
revoke all on function public.marketplace_prepare_admin_operator(text),public.marketplace_activate_admin_operator(text,uuid) from public,anon,authenticated,service_role,uu_admin_operator;
grant execute on function public.marketplace_prepare_admin_operator(text),public.marketplace_activate_admin_operator(text,uuid) to service_role;
-- Leave existing legacy moderation grants unchanged; ordinary users have no admin memberships.
grant execute on function public.marketplace_admin_overview(),
 public.marketplace_admin_reports(text,text,integer,timestamptz,uuid),
 public.marketplace_admin_report_audit(integer,timestamptz,uuid),
 public.marketplace_decide_content_report(uuid,text,text),
 public.marketplace_admin_reviews(text,text,integer,timestamptz,uuid),
 public.marketplace_admin_reported_review(uuid),
 public.marketplace_admin_set_review_status(uuid,uuid,text,text,text),
 public.marketplace_admin_review_audit(integer,timestamptz,uuid),
 public.marketplace_admin_review_photo_path(uuid,uuid,uuid),
 public.marketplace_admin_directory(text,text,integer,timestamptz,uuid),
 public.marketplace_admin_report_target(uuid),
 public.marketplace_admin_report_image(uuid,boolean),
 public.marketplace_admin_remediation_status(uuid),
 public.marketplace_admin_remediation_audit(integer,timestamptz,uuid) to uu_admin_operator;

-- Assert no inherited marketplace role or direct data privilege. PUBLIC is included by has_*_privilege.
do $acl$
begin
 if pg_has_role('uu_admin_operator','authenticated','MEMBER') or pg_has_role('uu_admin_operator','anon','MEMBER') or pg_has_role('uu_admin_operator','service_role','MEMBER') then raise exception 'Admin role inheritance is not isolated'; end if;
 if exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','marketplace_private','auth','storage') and c.relkind in ('r','p','v','m','f') and (has_table_privilege('uu_admin_operator',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege('uu_admin_operator',c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) then raise exception 'Unexpected direct admin data privilege'; end if;
 if exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prosecdef and has_function_privilege('uu_admin_operator',p.oid,'EXECUTE') and p.proname not in ('marketplace_admin_overview','marketplace_admin_reports','marketplace_admin_report_audit','marketplace_decide_content_report','marketplace_admin_reviews','marketplace_admin_reported_review','marketplace_admin_set_review_status','marketplace_admin_review_audit','marketplace_admin_review_photo_path','marketplace_admin_directory','marketplace_admin_report_target','marketplace_admin_report_image','marketplace_admin_remediation_status','marketplace_admin_remediation_audit','rls_auto_enable')) then raise exception 'Unexpected public admin definer function privilege'; end if;
end;$acl$;
notify pgrst,'reload schema';
commit;
