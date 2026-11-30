-- Protect the identity of a published Resale item and the terms relied on by
-- users who favorited or negotiated for it. Shop product operations are unchanged.
begin;

create or replace function marketplace_private.guard_resale_edit_integrity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  item_changed boolean;
  identity_changed boolean;
begin
  if old.listing_channel <> 'resale' or old.published_at is null then
    return new;
  end if;

  item_changed := row(
    new.title, new.description, new.price_cents, new.condition,
    new.pickup_area, new.preferred_payment_mode, new.preferred_fulfillment,
    new.meeting_area, new.meeting_location, new.meeting_location_provider,
    new.meeting_place_id, new.meeting_location_detail,
    new.estimated_delivery_fee_cents
  ) is distinct from row(
    old.title, old.description, old.price_cents, old.condition,
    old.pickup_area, old.preferred_payment_mode, old.preferred_fulfillment,
    old.meeting_area, old.meeting_location, old.meeting_location_provider,
    old.meeting_place_id, old.meeting_location_detail,
    old.estimated_delivery_fee_cents
  );

  if not item_changed then
    return new;
  end if;

  if old.status <> 'available' or new.status <> 'available' then
    raise exception 'Resale editing is locked after a transaction reservation.'
      using errcode = '23514';
  end if;

  -- Offer creation locks the parent Listing FOR UPDATE. The same row lock
  -- serializes this inspection with creation of active offers.
  if exists (
    select 1 from public.order_requests r
    where r.listing_id = old.id and r.status = 'active'
  ) or exists (
    select 1 from public.orders o
    where o.listing_id = old.id and o.holds_listing
  ) then
    raise exception 'Resale editing is locked while an offer or order is active.'
      using errcode = '23514';
  end if;

  -- A favorite bookmarks this very Listing ID. Do not let the seller change
  -- the bookmarked object's identity; allow only unchanged or lower prices.
  if exists (
    select 1 from public.listing_favorites f
    where f.listing_id = old.id
  ) then
    identity_changed := row(
      new.title, new.description, new.condition, new.pickup_area,
      new.preferred_payment_mode, new.preferred_fulfillment,
      new.meeting_area, new.meeting_location, new.meeting_location_provider,
      new.meeting_place_id, new.meeting_location_detail,
      new.estimated_delivery_fee_cents
    ) is distinct from row(
      old.title, old.description, old.condition, old.pickup_area,
      old.preferred_payment_mode, old.preferred_fulfillment,
      old.meeting_area, old.meeting_location, old.meeting_location_provider,
      old.meeting_place_id, old.meeting_location_detail,
      old.estimated_delivery_fee_cents
    );

    if identity_changed or new.price_cents > old.price_cents then
      raise exception 'Resale editing is limited to price reductions after a favorite.'
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function marketplace_private.guard_resale_edit_integrity()
  from public, anon, authenticated, service_role;

drop trigger if exists listings_resale_edit_integrity on public.listings;
create trigger listings_resale_edit_integrity
before update on public.listings
for each row execute function marketplace_private.guard_resale_edit_integrity();

commit;
