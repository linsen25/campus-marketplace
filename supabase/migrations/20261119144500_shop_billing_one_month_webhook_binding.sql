-- Server workers receive only a Stripe Checkout Session id.  This controlled
-- lookup resolves the internal owner/action binding without granting table
-- access to the worker role.
begin;
create function public.marketplace_shop_billing_one_month_checkout_binding(
  p_platform text,p_session_id text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare c marketplace_private.shop_billing_checkout_commands;
begin
  if auth.role() is distinct from 'service_role' or p_platform !~ '^acct_[A-Za-z0-9]+$'
     or p_session_id !~ '^cs_(test_)?[A-Za-z0-9]+$' then
    raise exception 'Trusted one-month reconciliation required.' using errcode='42501';
  end if;
  select * into c from marketplace_private.shop_billing_checkout_commands
  where provider='stripe' and provider_account_id=p_platform and provider_checkout_session_id=p_session_id
    and billing_term='one_month' and checkout_mode='payment' for key share;
  if not found then raise exception 'One-month Checkout binding was not found.' using errcode='23514'; end if;
  return jsonb_build_object('ownerId',c.owner_id,'actionId',c.action_id,'priceId',c.provider_price_id,'tier',c.tier);
end; $$;
revoke all on function public.marketplace_shop_billing_one_month_checkout_binding(text,text) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_shop_billing_one_month_checkout_binding(text,text) to service_role;
commit;
