-- A verified account may read its own safe membership projection, including
-- no_shop/not_started. Shop approval and creation remain separately enforced.
begin;

create or replace function public.marketplace_shop_membership() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null
     or not coalesce(marketplace_private.is_verified_user(), false) then
    raise exception 'Verified account required.' using errcode='42501';
  end if;
  return marketplace_private.shop_entitlements(auth.uid(), clock_timestamp());
end;$$;

revoke all on function public.marketplace_shop_membership() from public, anon, authenticated, service_role;
grant execute on function public.marketplace_shop_membership() to authenticated;

commit;
