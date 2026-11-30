-- LOCAL TEST FIXTURE ONLY — never copy this file into supabase/migrations.
-- It is installed only into the independently named, loopback-only
-- `uu_v1_local_trial` stack by scripts/local-trial-stack.cjs.  The fixture
-- deliberately refuses an account that owns any marketplace record, so it
-- cannot erase a real Shop, Listing, Order, or provider-payment history.
begin;

create or replace function public.marketplace_local_trial_reset(p_owner uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_trial_terms integer;
begin
  if current_setting('request.jwt.claim.role', true) is distinct from 'service_role' then
    raise exception 'Local Trial reset requires the service role.' using errcode = '42501';
  end if;
  if p_owner is null then
    raise exception 'Local Trial reset requires an owner.' using errcode = '22023';
  end if;

  -- Never turn this fixture into a general account cleanup operation.
  if exists (select 1 from public.shops s where s.owner_id = p_owner)
    or exists (select 1 from public.listings l where l.seller_id = p_owner)
    or exists (select 1 from public.order_requests o where o.buyer_id = p_owner or o.seller_id = p_owner)
    or exists (select 1 from public.orders o where o.buyer_id = p_owner or o.seller_id = p_owner)
    or exists (select 1 from marketplace_private.shop_billing_customers c where c.owner_id = p_owner)
    or exists (select 1 from marketplace_private.shop_billing_subscriptions s where s.owner_id = p_owner)
    or exists (select 1 from marketplace_private.shop_billing_invoices i where i.owner_id = p_owner) then
    raise exception 'Local Trial reset refuses accounts with Shop, trade, or provider records.' using errcode = '23505';
  end if;

  if exists (
    select 1
    from marketplace_private.shop_membership_terms t
    where t.owner_id = p_owner and t.source <> 'trial'
  ) then
    raise exception 'Local Trial reset refuses non-Trial Membership history.' using errcode = '23505';
  end if;

  select count(*) into v_trial_terms
  from marketplace_private.shop_membership_terms t
  where t.owner_id = p_owner and t.source = 'trial';

  -- The production domain intentionally makes this history immutable.  This
  -- transaction-local bypass exists only inside the disposable local stack;
  -- the function is installed from a non-migration fixture and is executable
  -- by service_role only.
  perform set_config('session_replication_role', 'replica', true);
  delete from marketplace_private.shop_membership_terms where owner_id = p_owner;
  delete from marketplace_private.shop_membership_commands where owner_id = p_owner;
  delete from marketplace_private.shop_memberships where owner_id = p_owner;
  perform set_config('session_replication_role', 'origin', true);

  return jsonb_build_object('outcome', 'reset', 'removedTrialTerms', v_trial_terms);
end;
$$;

revoke all on function public.marketplace_local_trial_reset(uuid) from public, anon, authenticated;
grant execute on function public.marketplace_local_trial_reset(uuid) to service_role;

notify pgrst, 'reload schema';
commit;
