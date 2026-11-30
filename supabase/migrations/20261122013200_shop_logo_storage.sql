-- Shop logos are deliberately independent from personal profile avatars.
begin;

alter table public.shops add column logo_path text
  check (logo_path is null or logo_path ~ ('^'||owner_id::text||'/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]webp$'));

create table marketplace_private.shop_logo_uploads (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete restrict,
  shop_id uuid not null references public.shops(id) on delete restrict,
  source_sha256 text not null check(source_sha256 ~ '^[0-9a-f]{64}$'),
  stored_sha256 text not null check(stored_sha256 ~ '^[0-9a-f]{64}$'),
  size_bytes integer not null check(size_bytes between 1 and 3145728),
  expected_path text,
  path text generated always as (owner_id::text||'/'||id::text||'.webp') stored unique,
  state text not null default 'pending' check(state in('pending','committed','retired')),
  created_at timestamptz not null default clock_timestamp(),
  committed_at timestamptz,
  retired_at timestamptz
);
alter table marketplace_private.shop_logo_uploads enable row level security;
revoke all on marketplace_private.shop_logo_uploads from public,anon,authenticated,service_role;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('shop-logos','shop-logos',false,3145728,array['image/webp'])
on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
create policy shop_logos_no_direct_client_access on storage.objects as restrictive
for all to anon,authenticated using(bucket_id<>'shop-logos') with check(bucket_id<>'shop-logos');

create function public.marketplace_prepare_shop_logo(p_owner uuid,p_action uuid,p_expected uuid,p_source_sha256 text,p_stored_sha256 text,p_size integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v marketplace_private.shop_logo_uploads; v_shop public.shops; v_expected_path text;
begin
  if auth.role() is distinct from 'service_role' or p_owner is null or p_action is null
    or p_source_sha256 !~ '^[0-9a-f]{64}$' or p_stored_sha256 !~ '^[0-9a-f]{64}$' or p_size not between 1 and 3145728 then
    raise exception 'Trusted Shop Logo upload required.' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('shop_logo:'||p_owner::text,0));
  select * into v_shop from public.shops where owner_id=p_owner for update;
  if not found then raise exception 'Owned Shop required.' using errcode='42501'; end if;
  v_expected_path:=case when p_expected is null then null else p_owner::text||'/'||p_expected::text||'.webp' end;
  select * into v from marketplace_private.shop_logo_uploads where id=p_action for update;
  if found then
    if v.owner_id<>p_owner or v.shop_id<>v_shop.id or v.source_sha256<>p_source_sha256 or v.stored_sha256<>p_stored_sha256 or v.size_bytes<>p_size or v.expected_path is distinct from v_expected_path then raise exception 'Shop Logo command conflict.' using errcode='23505'; end if;
    if v.state in('committed','retired') then return jsonb_build_object('complete',true,'currentPath',v_shop.logo_path); end if;
  else
    if v_shop.logo_path is distinct from v_expected_path then raise exception 'Shop Logo changed; reload before retrying.' using errcode='23505'; end if;
    insert into marketplace_private.shop_logo_uploads(id,owner_id,shop_id,source_sha256,stored_sha256,size_bytes,expected_path)
    values(p_action,p_owner,v_shop.id,p_source_sha256,p_stored_sha256,p_size,v_expected_path) returning * into v;
  end if;
  return jsonb_build_object('complete',false,'path',v.path);
end; $$;

create function public.marketplace_commit_shop_logo(p_owner uuid,p_action uuid)
returns text language plpgsql security definer set search_path='' as $$
declare v marketplace_private.shop_logo_uploads; v_shop public.shops;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Trusted Shop Logo upload required.' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('shop_logo:'||p_owner::text,0));
  select * into v_shop from public.shops where owner_id=p_owner for update; if not found then raise exception 'Owned Shop required.' using errcode='42501'; end if;
  select * into v from marketplace_private.shop_logo_uploads where id=p_action for update;
  if not found or v.owner_id<>p_owner or v.shop_id<>v_shop.id then raise exception 'Shop Logo unavailable.' using errcode='42501'; end if;
  if v.state in('committed','retired') then return v_shop.logo_path; end if;
  if v.state<>'pending' or v.created_at<clock_timestamp()-interval '24 hours' or v_shop.logo_path is distinct from v.expected_path
    or not exists(select 1 from storage.objects where bucket_id='shop-logos' and name=v.path) then raise exception 'Shop Logo upload is incomplete.' using errcode='23514'; end if;
  update marketplace_private.shop_logo_uploads set state='retired',retired_at=clock_timestamp() where shop_id=v_shop.id and state='committed';
  update marketplace_private.shop_logo_uploads set state='committed',committed_at=clock_timestamp() where id=v.id;
  update public.shops set logo_path=v.path where id=v_shop.id;
  return v.path;
end; $$;
revoke all on function public.marketplace_prepare_shop_logo(uuid,uuid,uuid,text,text,integer),public.marketplace_commit_shop_logo(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_prepare_shop_logo(uuid,uuid,uuid,text,text,integer),public.marketplace_commit_shop_logo(uuid,uuid) to service_role;
notify pgrst,'reload schema';
commit;
