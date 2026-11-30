-- R1 independent: Restore Resale CSV import's missing column grant, with
-- a mandatory, owner-scoped identity and content guard.
-- This is a forward-only migration. Do NOT modify older migration files.
begin;

create function marketplace_private.guard_resale_import_action()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  item record;
  payload jsonb;
begin
  if new.import_action_id is null then
    return new;
  end if;

  if actor is null or new.seller_id is distinct from actor
     or new.listing_channel is distinct from 'resale'
     or not coalesce(marketplace_private.is_verified_user(), false) then
    raise exception 'Invalid Resale import authorization.' using errcode='42501';
  end if;

  -- Lock the durable import row. The public claim RPC must have moved it to
  -- 'creating' before a corresponding listing is inserted.
  select r.input, b.owner_id, b.listing_channel, b.status, r.status as row_status
    into item
    from marketplace_private.listing_import_rows r
    join marketplace_private.listing_import_batches b on b.id = r.batch_id
    where r.creation_action_id = new.import_action_id
    for update of r;

  if not found or item.owner_id is distinct from actor
     or item.listing_channel is distinct from 'resale'
     or item.row_status is distinct from 'creating'
     or item.status is distinct from 'processing' then
    raise exception 'Invalid Resale import action.' using errcode='42501';
  end if;

  payload := item.input;
  -- Do not let a client attach a legitimate action ID to a different product.
  if new.title is distinct from payload->>'title'
     or new.description is distinct from payload->>'description'
     or new.price_cents is distinct from (payload->>'priceCents')::bigint
     or new.currency is distinct from 'CAD'
     or new.category is distinct from payload->>'category'
     or new.subcategory is distinct from (payload->>'subcategory')
     or new.condition is distinct from payload->>'condition'
     or new.pickup_area is distinct from (payload->>'pickupArea')
     or new.preferred_fulfillment is distinct from payload->>'fulfillment'
     or new.preferred_payment_mode is distinct from payload->>'paymentMethod'
     or new.estimated_delivery_fee_cents is distinct from (payload->>'estimatedDeliveryFeeCents')::bigint
     or new.expected_image_count is distinct from jsonb_array_length(payload->'imageUrls')
     or new.published_at is not null
     or new.status is distinct from 'available' then
    raise exception 'Resale import listing does not match its source row.' using errcode='23514';
  end if;

  return new;
end;
$$;

revoke all on function marketplace_private.guard_resale_import_action()
  from public, anon, authenticated, service_role;

create trigger listings_resale_import_action_guard
before insert on public.listings
for each row execute function marketplace_private.guard_resale_import_action();

-- Supabase/PostgreSQL column grants are distinct from full-table grants.
-- Do not grant UPDATE, and do not expand rights on any other field.
grant insert(import_action_id) on public.listings to authenticated;

commit;
