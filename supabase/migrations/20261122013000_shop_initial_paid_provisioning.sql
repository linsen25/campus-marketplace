-- A paid Provider Term is sufficient to create an initial Shop, but never to
-- operate one before the Shop exists.  This is deliberately separate from the
-- approved-application (Free Beta) provisioning path.
begin;

create table marketplace_private.shop_initial_provisioning_commands (
  owner_id uuid not null references auth.users(id) on delete restrict,
  action_id uuid not null,
  input_digest text not null check (input_digest ~ '^[0-9a-f]{64}$'),
  shop_id uuid references public.shops(id) on delete restrict,
  created_at timestamptz not null default clock_timestamp(),
  completed_at timestamptz,
  primary key (owner_id, action_id)
);
alter table marketplace_private.shop_initial_provisioning_commands enable row level security;
revoke all on marketplace_private.shop_initial_provisioning_commands from public, anon, authenticated, service_role;

create function marketplace_private.can_provision_initial_shop(p_owner uuid, p_at timestamptz)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare v_provider jsonb;
begin
  if p_owner is null or p_at is null or not isfinite(p_at) then return false; end if;
  if exists(select 1 from public.shops where owner_id=p_owner) then return false; end if;
  -- `shop_provider_entitlements` is only populated from verified Invoice or
  -- Payment proofs.  Grace and suspended coverage are intentionally excluded.
  v_provider:=marketplace_private.shop_provider_entitlements(p_owner,p_at);
  return coalesce(v_provider->>'status','')='active'
    and coalesce(v_provider->>'effectiveTier','') in ('plus','pro');
end; $$;
revoke all on function marketplace_private.can_provision_initial_shop(uuid,timestamptz) from public,anon,authenticated,service_role;

create or replace function public.marketplace_shop_membership() returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_membership jsonb; v_now timestamptz:=clock_timestamp();
begin
  if auth.uid() is null or not coalesce(marketplace_private.is_verified_user(),false) then
    raise exception 'Verified account required.' using errcode='42501';
  end if;
  v_membership:=marketplace_private.shop_entitlements(auth.uid(),v_now);
  return v_membership || jsonb_build_object(
    'canProvisionInitialShop', marketplace_private.can_provision_initial_shop(auth.uid(),v_now));
end; $$;
revoke all on function public.marketplace_shop_membership() from public,anon,authenticated,service_role;
grant execute on function public.marketplace_shop_membership() to authenticated;

create function public.marketplace_provision_initial_paid_shop(p_input jsonb,p_action_id uuid)
returns table(id uuid,owner_id uuid,name text,category text,description text,created_at timestamptz,updated_at timestamptz)
language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_name text; v_category text; v_description text;
  v_digest text; v_command marketplace_private.shop_initial_provisioning_commands;
  v_shop public.shops; v_trim_chars constant text:=U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
begin
  if v_actor is null or p_action_id is null or not coalesce(marketplace_private.is_verified_user(),false) then
    raise exception 'Verified paid Shop owner required.' using errcode='42501';
  end if;
  if jsonb_typeof(p_input) is distinct from 'object' or not(p_input ?& array['name','category','description'])
    or exists(select 1 from jsonb_object_keys(p_input) k where k not in ('name','category','description'))
    or jsonb_typeof(p_input->'name') is distinct from 'string' or jsonb_typeof(p_input->'category') is distinct from 'string'
    or jsonb_typeof(p_input->'description') is distinct from 'string' then
    raise exception 'Provide valid Shop profile fields.' using errcode='23514';
  end if;
  v_name:=btrim(p_input->>'name',v_trim_chars); v_category:=p_input->>'category'; v_description:=btrim(p_input->>'description',v_trim_chars);
  if marketplace_private.shop_profile_text_length(v_name) not between 1 and 40 or marketplace_private.shop_profile_text_length(v_description) not between 0 and 200
    or v_category not in ('Clothing & Accessories','Electronics','Collectibles','Home & Living') then
    raise exception 'Check the Shop profile fields.' using errcode='23514';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('initial_paid_shop:'||v_actor::text,0));
  v_digest:=encode(extensions.digest(jsonb_build_object('name',v_name,'category',v_category,'description',v_description)::text,'sha256'),'hex');
  select c.* into v_command
    from marketplace_private.shop_initial_provisioning_commands c
    where c.owner_id=v_actor and c.action_id=p_action_id
    for update;
  if found then
    if v_command.input_digest<>v_digest or v_command.shop_id is null then raise exception 'Conflicting Shop provisioning retry.' using errcode='23505'; end if;
    select s.* into v_shop from public.shops s where s.id=v_command.shop_id;
    return query select v_shop.id,v_shop.owner_id,v_shop.name,v_shop.category,v_shop.description,v_shop.created_at,v_shop.updated_at;
    return;
  end if;
  select s.* into v_shop from public.shops s where s.owner_id=v_actor for update;
  if found then return query select v_shop.id,v_shop.owner_id,v_shop.name,v_shop.category,v_shop.description,v_shop.created_at,v_shop.updated_at; return; end if;
  if not marketplace_private.can_provision_initial_shop(v_actor,clock_timestamp()) then raise exception 'Trusted active paid Membership required.' using errcode='42501'; end if;
  insert into public.shops(owner_id,name,category,description) values(v_actor,v_name,v_category,v_description) returning * into v_shop;
  insert into marketplace_private.shop_initial_provisioning_commands(owner_id,action_id,input_digest,shop_id,completed_at) values(v_actor,p_action_id,v_digest,v_shop.id,clock_timestamp());
  return query select v_shop.id,v_shop.owner_id,v_shop.name,v_shop.category,v_shop.description,v_shop.created_at,v_shop.updated_at;
end; $$;
revoke all on function public.marketplace_provision_initial_paid_shop(jsonb,uuid) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_provision_initial_paid_shop(jsonb,uuid) to authenticated;

notify pgrst,'reload schema';
commit;
