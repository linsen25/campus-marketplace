-- Reconcile environments whose historical Membership migrations were applied
-- under different version identifiers. This bridge never grants access based
-- on a client value: it requires the final initial-provisioning contract and
-- then reasserts the verified-account Trial projection.
begin;

do $bridge$
declare
  v_membership regprocedure := 'public.marketplace_shop_membership()'::regprocedure;
  v_trial regprocedure := 'public.marketplace_claim_shop_trial(uuid)'::regprocedure;
  v_provision regprocedure := 'public.marketplace_provision_initial_paid_shop(jsonb,uuid)'::regprocedure;
  v_can_provision regprocedure := 'marketplace_private.can_provision_initial_shop(uuid,timestamptz)'::regprocedure;
  v_definition text;
  v_config text[];
begin
  if to_regprocedure('marketplace_private.is_verified_user()') is null
     or to_regprocedure('marketplace_private.shop_entitlements(uuid,timestamptz)') is null
     or to_regprocedure('marketplace_private.shop_provider_entitlements(uuid,timestamptz)') is null
     or to_regclass('marketplace_private.shop_memberships') is null
     or to_regclass('marketplace_private.shop_membership_terms') is null
     or to_regclass('marketplace_private.shop_membership_commands') is null then
    raise exception 'Verified Trial prerequisites are not installed.' using errcode='55000';
  end if;

  foreach v_membership in array array[v_membership,v_trial,v_provision,v_can_provision] loop
    select pg_get_functiondef(p.oid), p.proconfig
      into v_definition, v_config
      from pg_proc p where p.oid=v_membership::oid;
    if v_definition is null
       or position('security definer' in lower(v_definition))=0
       or not exists(
         select 1 from unnest(coalesce(v_config,array[]::text[])) setting
         where setting in ('search_path=','search_path=""')
       ) then
      raise exception 'Unexpected Membership function security boundary: %', v_membership using errcode='55000';
    end if;
  end loop;
end;
$bridge$;

create or replace function marketplace_private.can_provision_initial_shop(
  p_owner uuid,
  p_at timestamptz
) returns boolean
language plpgsql stable security definer set search_path='' as $$
declare v_provider jsonb;
begin
  if p_owner is null or p_at is null or not isfinite(p_at) then return false; end if;
  if exists(select 1 from public.shops where owner_id=p_owner) then return false; end if;
  if exists(
    select 1 from marketplace_private.shop_membership_terms t
    where t.owner_id=p_owner and t.source='trial' and t.tier='pro'
      and t.starts_at<=p_at and t.ends_at>p_at
  ) then return true; end if;
  v_provider:=marketplace_private.shop_provider_entitlements(p_owner,p_at);
  return coalesce(v_provider->>'status','')='active'
    and coalesce(v_provider->>'effectiveTier','') in ('plus','pro');
end; $$;

create or replace function public.marketplace_claim_shop_trial(p_action_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_actor uuid:=auth.uid(); v_now timestamptz:=clock_timestamp();
  v_member marketplace_private.shop_memberships;
  v_prior marketplace_private.shop_membership_commands;
  v_cycle uuid; v_membership jsonb;
  v_digest text:=encode(extensions.digest('{}'::text,'sha256'),'hex');
begin
  if v_actor is null or p_action_id is null
     or not coalesce(marketplace_private.is_verified_user(),false) then
    raise exception 'Verified account required.' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('initial_shop_trial:'||v_actor::text,0));
  select * into v_prior from marketplace_private.shop_membership_commands
    where owner_id=v_actor and action='trial' and action_id=p_action_id for update;
  if found then
    if v_prior.input_digest<>v_digest then raise exception 'Conflicting Trial retry.' using errcode='23505'; end if;
    return jsonb_set(v_prior.result,'{membership}',marketplace_private.shop_entitlements(v_actor,v_now));
  end if;
  insert into marketplace_private.shop_memberships(owner_id) values(v_actor) on conflict do nothing;
  select * into strict v_member from marketplace_private.shop_memberships where owner_id=v_actor for update;
  if v_member.trial_claimed_at is not null or v_member.renewal_consent_ref is not null
     or v_member.pending_renewal_ref is not null or exists(
       select 1 from marketplace_private.shop_membership_terms t where t.owner_id=v_actor
         and (t.ends_at>v_now or (t.source='paid' and t.ends_at+interval '5 days'>v_now))
     ) then raise exception 'Trial is already used or membership conflicts remain.' using errcode='23505'; end if;
  v_cycle:=gen_random_uuid();
  update marketplace_private.shop_memberships set trial_claimed_at=v_now,cycle_id=v_cycle,
    anchor_local=timezone('America/Toronto',v_now),scheduled_tier=null,scheduled_at=null,revision=revision+1
    where owner_id=v_actor;
  insert into marketplace_private.shop_membership_terms(
    owner_id,cycle_id,ordinal,source,tier,starts_at,ends_at,base_price_cents,command_action,command_id
  ) values(
    v_actor,v_cycle,2,'trial','pro',v_now,
    marketplace_private.shop_calendar_boundary(timezone('America/Toronto',v_now),2),
    0,'trial',p_action_id
  );
  v_membership:=marketplace_private.shop_entitlements(v_actor,v_now);
  insert into marketplace_private.shop_membership_commands(
    owner_id,action,action_id,input_digest,proof_key,input,result,recorded_at
  ) values(
    v_actor,'trial',p_action_id,v_digest,null,'{}'::jsonb,
    jsonb_build_object('outcome','applied','membership',v_membership),v_now
  );
  return jsonb_build_object('outcome','applied','membership',v_membership);
end; $$;

create or replace function public.marketplace_shop_membership() returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_membership jsonb; v_now timestamptz:=clock_timestamp(); v_trial_eligible boolean;
begin
  if auth.uid() is null or not coalesce(marketplace_private.is_verified_user(),false) then
    raise exception 'Verified account required.' using errcode='42501';
  end if;
  v_membership:=marketplace_private.shop_entitlements(auth.uid(),v_now);
  v_trial_eligible:=not exists(select 1 from public.shops where owner_id=auth.uid())
    and not coalesce((v_membership->>'trialClaimed')::boolean,false)
    and not exists(
      select 1 from marketplace_private.shop_membership_terms t where t.owner_id=auth.uid()
        and (t.ends_at>v_now or (t.source='paid' and t.ends_at+interval '5 days'>v_now))
    );
  return v_membership || jsonb_build_object(
    'trialEligible',v_trial_eligible,
    'canProvisionInitialShop',marketplace_private.can_provision_initial_shop(auth.uid(),v_now)
  );
end; $$;

revoke all on function marketplace_private.can_provision_initial_shop(uuid,timestamptz)
  from public,anon,authenticated,service_role;
revoke all on function public.marketplace_shop_membership(),public.marketplace_claim_shop_trial(uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.marketplace_shop_membership(),public.marketplace_claim_shop_trial(uuid)
  to authenticated;

notify pgrst,'reload schema';
commit;
