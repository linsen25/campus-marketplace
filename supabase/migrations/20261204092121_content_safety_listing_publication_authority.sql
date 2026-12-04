-- Requires 20261204090431_review_content_safety_write_authority.sql.
-- Listing drafts remain editable; only a transition to public visibility or a
-- public-text edit is guarded. This keeps image/upload and inventory flows
-- separate while preventing direct finalize/update RPC bypasses.
create function marketplace_private.guard_listing_public_text_safety()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op <> 'UPDATE' then return new; end if;
  if (old.published_at is null and new.published_at is not null)
     or (old.published_at is not null and
         (new.title,new.description) is distinct from (old.title,old.description)) then
    perform marketplace_private.require_content_safety_text(
      new.seller_id,
      'listing_text',
      new.id::text || ':public_text',
      new.title || E'\n' || new.description
    );
  end if;
  return new;
end;
$$;
revoke all on function marketplace_private.guard_listing_public_text_safety() from public,anon,authenticated,service_role;
create trigger uu_listing_public_text_content_safety
before update on public.listings
for each row execute function marketplace_private.guard_listing_public_text_safety();
