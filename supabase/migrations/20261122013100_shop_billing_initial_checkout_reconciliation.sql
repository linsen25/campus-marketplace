-- Permit a verified owner without a Shop to prepare the first Billing Checkout.
-- The checkout command remains service-only; it grants no entitlement and its
-- result is still unusable until webhook reconciliation creates a verified term.
begin;
do $$
declare v_source text; v_expected text:=E'  perform 1 from public.shops s where s.owner_id=p_owner for key share;\n  if not found then raise exception \'Owned Shop required.\' using errcode=\'42501\'; end if;';
  v_replacement text:=E'  -- Existing Shop owners retain the historical path.  A first paid Shop may\n  -- not yet exist, but only a verified account may enter the service-only command.\n  if not exists(select 1 from public.shops s where s.owner_id=p_owner) and not exists(\n    select 1 from auth.users u where u.id=p_owner and u.email_confirmed_at is not null\n  ) then raise exception \'Verified Billing owner required.\' using errcode=\'42501\'; end if;';
begin
  select pg_get_functiondef('public.marketplace_shop_billing_checkout_command(text,uuid,uuid,text,jsonb)'::regprocedure) into v_source;
  if v_source is null or position(v_expected in v_source)=0
    or position('security definer' in lower(v_source))=0
    or (
      position('set search_path = \'\'' in lower(v_source))=0
      and position('set search_path to \'\'' in lower(v_source))=0
    ) then
    raise exception 'Unexpected Shop Billing checkout command definition; refusing initial-checkout patch.' using errcode='55000';
  end if;
  execute replace(v_source,v_expected,v_replacement);
end $$;
revoke all on function public.marketplace_shop_billing_checkout_command(text,uuid,uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_shop_billing_checkout_command(text,uuid,uuid,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
