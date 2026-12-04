-- Requires 20261204090431_review_content_safety_write_authority.sql and the
-- already-staged Shop About schema.  This is forward-only and deliberately
-- keeps membership, billing, logo, and tag flows outside the text boundary.
--
-- The trusted server records a short-lived receipt against the stable owner
-- key before these writes.  Direct authenticated RPC/table paths cannot mint a
-- matching receipt because recording remains service_role-only.

create function marketplace_private.guard_shop_profile_content_safety()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_op = 'UPDATE'
     and (new.name, new.description, new.about)
         is not distinct from (old.name, old.description, old.about) then
    return new;
  end if;

  perform marketplace_private.require_content_safety_text(
    new.owner_id,
    'shop_text',
    new.owner_id::text || ':shop-profile',
    new.name || E'\n' || new.description || E'\n' || coalesce(new.about, '')
  );
  return new;
end;
$function$;

revoke all on function marketplace_private.guard_shop_profile_content_safety()
  from public, anon, authenticated, service_role;

drop trigger if exists uu_shop_profile_content_safety on public.shops;
create trigger uu_shop_profile_content_safety
before insert or update of name, description, about on public.shops
for each row execute function marketplace_private.guard_shop_profile_content_safety();
