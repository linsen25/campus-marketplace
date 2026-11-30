-- Align the real Shop Analysis read with the verified-only Trial and
-- Provisioning contract. This bridge is deliberately narrow: it refuses to
-- replace an unexpected implementation and preserves the existing function's
-- owner, SECURITY DEFINER boundary, fixed search_path, and entitlement logic.
begin;

do $bridge$
declare
  v_analysis regprocedure := 'public.marketplace_shop_analysis(text)'::regprocedure;
  v_definition text;
  v_security_definer boolean;
  v_config text[];
begin
  if to_regprocedure('marketplace_private.is_verified_user()') is null
     or to_regprocedure('marketplace_private.is_western_user()') is null
     or to_regprocedure('marketplace_private.shop_entitlements(uuid,timestamptz)') is null
     or to_regclass('public.shops') is null then
    raise exception 'Verified Shop Analysis prerequisites are not installed.'
      using errcode='55000';
  end if;

  select pg_get_functiondef(p.oid), p.prosecdef, p.proconfig
    into v_definition, v_security_definer, v_config
    from pg_proc p
    where p.oid=v_analysis::oid;

  if v_definition is null
     or not v_security_definer
     or not exists(
       select 1 from unnest(coalesce(v_config,array[]::text[])) setting
       where setting in ('search_path=','search_path=""')
     )
     or position('marketplace_private.is_western_user()' in v_definition)=0
     or position('marketplace_private.shop_entitlements(actor,at_time)' in v_definition)=0
     or position('select id into shop from public.shops where owner_id=actor' in v_definition)=0
     or position('canUseShopAnalytics' in v_definition)=0 then
    raise exception 'Unexpected Shop Analysis definition; refusing verified-access reconciliation.'
      using errcode='55000';
  end if;

  if length(v_definition)-length(replace(v_definition,'marketplace_private.is_western_user()',''))
       <> length('marketplace_private.is_western_user()') then
    raise exception 'Unexpected multiple Shop Analysis Western checks; refusing reconciliation.'
      using errcode='55000';
  end if;

  execute replace(
    v_definition,
    'marketplace_private.is_western_user()',
    'marketplace_private.is_verified_user()'
  );

  select pg_get_functiondef(p.oid), p.prosecdef, p.proconfig
    into v_definition, v_security_definer, v_config
    from pg_proc p
    where p.oid=v_analysis::oid;
  if v_definition is null
     or not v_security_definer
     or not exists(
       select 1 from unnest(coalesce(v_config,array[]::text[])) setting
       where setting in ('search_path=','search_path=""')
     )
     or position('marketplace_private.is_western_user()' in v_definition)<>0
     or position('marketplace_private.is_verified_user()' in v_definition)=0
     or position('marketplace_private.shop_entitlements(actor,at_time)' in v_definition)=0
     or position('canUseShopAnalytics' in v_definition)=0 then
    raise exception 'Shop Analysis verified-access reconciliation did not preserve its security contract.'
      using errcode='55000';
  end if;
end;
$bridge$;

revoke all on function public.marketplace_shop_analysis(text)
  from public,anon,authenticated,service_role;
grant execute on function public.marketplace_shop_analysis(text) to authenticated;

notify pgrst,'reload schema';
commit;
