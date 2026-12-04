-- Inventory closure: bound adjustment receipts and provenance-backed restock.
-- Keep historical migrations intact; do not apply alongside unrelated pending migrations.
begin;
do $fence$
declare x record;
begin
 for x in select * from (values
 ('public.marketplace_shop_inventory(uuid,jsonb)','affa8e55dcf628389c5f70f333854a35'),
 ('marketplace_private.settle_shop_inventory_order(uuid,text)','2d1df4f675c6d76e29db3033e2b8b4ec'),
 ('marketplace_private.protect_listing_publication()','c3ad41ef71bbd6768cb336c181af3cdd'),
 ('marketplace_private.guard_shop_inventory_adjustment_subject()','e0134868591f98754d0ace33b38b6357'),
 ('marketplace_private.guard_shop_listing_archive()','24f4bdc19c07f0882f914c4941690500'),
 ('marketplace_private.protect_listing_inventory()','9ad37f5f849c87761701f3c161c9ddbf'),
 ('marketplace_private.is_shop_operator(uuid)','b12c6a971cf513a79b16452b2205d879'),
 ('marketplace_private.admin_transaction_restricted(uuid)','4eeb31326baabdadf381aab19952ae8e'),
 ('marketplace_private.guard_shop_product()','d85f06473196ae24fd584237a40a30a9'),
 ('marketplace_private.guard_new_shop_transaction()','f50a48fe5366373d18cec92bda2828d6')
 ) v(signature,hash) loop
  if (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid=to_regprocedure(x.signature)) is distinct from x.hash then
   raise exception 'Inventory closure baseline mismatch: %',x.signature;
  end if;
 end loop;
 if (select count(*) from pg_trigger where not tgisinternal and tgenabled='O' and tgrelid='public.orders'::regclass and tgname in ('b15_reserve_shop_inventory','orders_shop_inventory_terminal'))<>2
   or (select count(*) from pg_trigger where not tgisinternal and tgenabled='O' and tgrelid='public.listings'::regclass and tgname in ('listings_publication_boundary','listings_inventory_guard','listings_shop_archive_guard','listings_shop_product_guard','aaa_admin_restricted_listing'))<>5 then
   raise exception 'Inventory closure required trigger is missing or disabled.';
 end if;
 if exists(select 1 from pg_class c where c.oid in ('marketplace_private.shop_inventory'::regclass,'marketplace_private.shop_inventory_adjustments'::regclass,'marketplace_private.shop_inventory_order_reservations'::regclass) and (not c.relrowsecurity or has_table_privilege('authenticated',c.oid,'SELECT') or has_table_privilege('authenticated',c.oid,'UPDATE') or has_table_privilege('anon',c.oid,'SELECT'))) then
   raise exception 'Inventory closure private table boundary changed.';
 end if;
end;$fence$;

alter table marketplace_private.shop_inventory_adjustments add column expected_revision bigint;
alter table marketplace_private.shop_inventory_adjustments add constraint shop_inventory_manual_request_binding
 check ((reason='manual_adjustment' and expected_revision is not null and expected_revision between 1 and 9007199254740991)
     or (reason<>'manual_adjustment' and expected_revision is null)) not valid;
-- An order reservation is an authoritative private source, not a user-controlled Listing flag.
alter table marketplace_private.shop_inventory add column natural_sold_out_order_id uuid
 references marketplace_private.shop_inventory_order_reservations(order_id) on delete restrict;

-- Backfill only where the immutable latest adjustment, terminal Order and sold
-- reservation jointly prove a final-unit sale, with no later ledger/reservation.
-- Unknown legacy/manual Sold rows remain Sold and are never inferred from status alone.
update marketplace_private.shop_inventory i set natural_sold_out_order_id=r.order_id
from public.listings l, marketplace_private.shop_inventory_order_reservations r,
     marketplace_private.shop_inventory_adjustments a, public.orders o
where l.id=i.listing_id and l.listing_channel='shop' and l.seller_id=i.owner_id
 and l.status='sold' and l.published_at is not null and l.archived_at is null and l.reserved_order_id is null
 and i.on_hand_quantity=0 and i.reserved_quantity=0
 and r.listing_id=i.listing_id and r.shop_id=i.shop_id and r.owner_id=i.owner_id and r.state='sold'
 and a.inventory_listing_id=i.listing_id and a.shop_id=i.shop_id and a.actor_id=i.owner_id and a.action_id=r.order_id
 and a.reason='order_completion' and a.delta=-1 and a.before_on_hand_quantity=1 and a.after_on_hand_quantity=0
 and o.id=r.order_id and o.listing_id=l.id and o.seller_id=i.owner_id and o.order_protocol_version=2
 and o.lifecycle_status='completed' and not o.holds_listing
 and not exists(select 1 from public.orders live where live.listing_id=l.id and (live.holds_listing or live.lifecycle_status='open'))
 and not exists(select 1 from marketplace_private.shop_inventory_adjustments later where later.inventory_listing_id=i.listing_id and later.id<>a.id and later.created_at>=a.created_at)
 and not exists(select 1 from marketplace_private.shop_inventory_order_reservations later where later.listing_id=i.listing_id and later.order_id<>r.order_id and later.reserved_at>=r.sold_at);

create or replace function marketplace_private.protect_listing_publication() returns trigger
language plpgsql security definer set search_path='' as $fn$
declare moderation_action uuid; recorded marketplace_private.admin_listing_moderation_actions;
begin
  if tg_op = 'INSERT' then
    if new.published_at is not null or new.status <> 'available' then
      raise exception 'Create an unpublished available listing first.' using errcode = '23514';
    end if;
    return new;
  end if;
  if new.expected_image_count is distinct from old.expected_image_count then
    raise exception 'The creation image manifest is immutable.' using errcode = '23514';
  end if;
  if old.status = 'sold' and row(new.title,new.price_cents,new.description,new.condition,new.pickup_area,new.status)
    is distinct from row(old.title,old.price_cents,old.description,old.condition,old.pickup_area,old.status) then
    -- The only exception is a fresh, owner-bound stock adjustment backed by
    -- a private order-completion provenance record. No client-set GUC is trusted.
    if not (
      new.status='available' and old.listing_channel='shop'
      and old.published_at is not null and old.archived_at is null
      and old.reserved_order_id is null and new.reserved_order_id is null
      and auth.uid() is not distinct from old.seller_id
      and coalesce(marketplace_private.is_verified_user(),false)
      and coalesce(marketplace_private.is_shop_operator(old.seller_id),false)
      and not marketplace_private.admin_transaction_restricted(old.seller_id)
      and (to_jsonb(new)-array['status','updated_at','search_text'])
          is not distinct from (to_jsonb(old)-array['status','updated_at','search_text'])
      and not exists(select 1 from public.orders o where o.listing_id=old.id and (o.holds_listing or o.lifecycle_status='open'))
      and exists(
        select 1 from marketplace_private.shop_inventory i
        join marketplace_private.shop_inventory_order_reservations r
          on r.order_id=i.natural_sold_out_order_id and r.listing_id=i.listing_id and r.shop_id=i.shop_id and r.owner_id=i.owner_id
        join public.orders o on o.id=r.order_id and o.listing_id=i.listing_id and o.seller_id=i.owner_id
        join marketplace_private.shop_inventory_adjustments a on a.inventory_listing_id=i.listing_id
        where i.listing_id=old.id and i.owner_id=old.seller_id and i.reserved_quantity=0 and i.available_quantity>0
          and r.state='sold' and o.lifecycle_status='completed' and not o.holds_listing
          and a.reason='manual_adjustment' and a.actor_id=old.seller_id and a.shop_id=i.shop_id
          and a.expected_revision=i.revision-1 and a.delta>0 and a.before_on_hand_quantity=0
          and a.after_on_hand_quantity=i.on_hand_quantity
      )
    ) then raise exception 'Sold listings cannot be edited.' using errcode = '23514'; end if;
  end if;
  if (old.status,new.status) in (('available','moderated'),('moderated','available')) then
    begin moderation_action:=current_setting('marketplace_private.admin_listing_moderation_action',true)::uuid;
    exception when invalid_text_representation then moderation_action:=null; end;
    select * into recorded from marketplace_private.admin_listing_moderation_actions a
      where a.action_id=moderation_action and a.listing_id=old.id and a.actor_id=auth.uid()
        and a.previous_status=old.status and a.next_status=new.status;
    if not found or not exists(select 1 from marketplace_private.admin_members m where m.user_id=auth.uid() and m.role='administrator') then
      raise exception 'Administrator moderation action required.' using errcode='42501';
    end if;
  elsif old.status='moderated' and new is distinct from old then
    raise exception 'Removed listings can only be restored by an administrator.' using errcode='42501';
  end if;
  if new.published_at is distinct from old.published_at then
    if old.published_at is not null or new.published_at is null or new.status <> 'available' then
      raise exception 'Publication cannot be reversed or changed.' using errcode = '23514';
    end if;
    perform marketplace_private.assert_listing_images_complete(new);
  elsif old.published_at is null and new.status <> 'available' then
    raise exception 'Publish before marking a listing sold.' using errcode = '23514';
  end if;
  return new;
end;$fn$;

create or replace function marketplace_private.settle_shop_inventory_order(
  p_order_id uuid,
  p_terminal_state text
) returns void
language plpgsql security definer set search_path='' as $$
declare
  o public.orders;
  l public.listings;
  i marketplace_private.shop_inventory;
  r marketplace_private.shop_inventory_order_reservations;
  t timestamptz:=clock_timestamp();
begin
  if p_terminal_state not in ('completed','released') then
    raise exception 'Valid Shop inventory terminal state required.' using errcode='23514';
  end if;
  select * into o from public.orders where id=p_order_id for key share;
  if not found then
    raise exception 'Order required.' using errcode='23514';
  end if;
  select * into r from marketplace_private.shop_inventory_order_reservations
   where order_id=o.id for update;
  if not found then
    return;
  end if;
  select * into l from public.listings where id=r.listing_id for update;
  select * into i from marketplace_private.shop_inventory
   where listing_id=r.listing_id and shop_id=r.shop_id and owner_id=r.owner_id for update;
  if not found or l.listing_channel <> 'shop' or o.listing_id is distinct from r.listing_id
    or o.seller_id is distinct from r.owner_id then
    raise exception 'Shop inventory reservation integrity failure.' using errcode='23514';
  end if;
  if p_terminal_state='completed' then
    if r.state='sold' then return; end if;
    if r.state <> 'reserved' or o.lifecycle_status <> 'completed' or o.holds_listing then
      raise exception 'Completed reserved Shop Order required.' using errcode='23514';
    end if;
    update marketplace_private.shop_inventory
       set on_hand_quantity=on_hand_quantity-1,
           reserved_quantity=reserved_quantity-1,
           revision=revision+1,
           updated_at=t
     where listing_id=i.listing_id
       and on_hand_quantity >= 1
       and reserved_quantity >= 1
     returning * into i;
    if not found then
      raise exception 'Shop inventory completion underflow.' using errcode='23514';
    end if;
    insert into marketplace_private.shop_inventory_adjustments(
      inventory_listing_id,listing_id,shop_id,actor_id,action_id,reason,
      delta,before_on_hand_quantity,after_on_hand_quantity
    ) values(
      i.listing_id,i.listing_id,i.shop_id,o.seller_id,o.id,'order_completion',
      -1,i.on_hand_quantity+1,i.on_hand_quantity
    );
    update marketplace_private.shop_inventory_order_reservations
       set state='sold', sold_at=t
     where order_id=o.id and state='reserved';
    update public.listings
       set status=case when i.available_quantity > 0 then 'available' else 'sold' end,
           reserved_order_id=null
     where id=l.id and reserved_order_id=o.id;
    if found and l.published_at is not null and l.archived_at is null
      and l.status in ('pending','reserved') and i.on_hand_quantity=0 and i.reserved_quantity=0 then
      update marketplace_private.shop_inventory set natural_sold_out_order_id=o.id
        where listing_id=i.listing_id;
    end if;
    return;
  end if;
  if r.state='released' then return; end if;
  if r.state <> 'reserved' or o.lifecycle_status not in ('cancelled','expired')
    or o.holds_listing then
    raise exception 'Released Shop Order required.' using errcode='23514';
  end if;
  update marketplace_private.shop_inventory
     set reserved_quantity=reserved_quantity-1,
         revision=revision+1,
         updated_at=t
   where listing_id=i.listing_id and reserved_quantity >= 1
   returning * into i;
  if not found then
    raise exception 'Shop inventory release underflow.' using errcode='23514';
  end if;
  update marketplace_private.shop_inventory_order_reservations
     set state='released', released_at=t
   where order_id=o.id and state='reserved';
  update public.listings
     set status='available', reserved_order_id=null
   where id=l.id and reserved_order_id=o.id;
end;
$$;

create or replace function public.marketplace_shop_inventory(p_listing_id uuid, p_change jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); l public.listings; s public.shops; i marketplace_private.shop_inventory;
  prior marketplace_private.shop_inventory_adjustments; delta_value integer; expected_revision bigint;
  next_on_hand integer; v_action_id uuid;
begin
  if actor is null or not coalesce(marketplace_private.is_verified_user(),false)
    or not coalesce(marketplace_private.is_shop_operator(actor),false) then
    raise exception 'Approved Shop account required.' using errcode='42501';
  end if;
  -- Match the restriction writer's serialization before taking Listing locks.
  if p_change is not null then
    perform pg_advisory_xact_lock(hashtextextended('admin-transaction-admission:'||actor::text,0));
  end if;
  select * into s from public.shops where owner_id=actor for key share;
  if not found or not coalesce(marketplace_private.is_shop_operator(actor),false) then
    raise exception 'Owned operating Shop required.' using errcode='42501';
  end if;
  select * into l from public.listings where id=p_listing_id for update;
  if not found or l.listing_channel<>'shop' or l.seller_id is distinct from actor then
    raise exception 'Owned Shop product required.' using errcode='42501';
  end if;
  select * into i from marketplace_private.shop_inventory
   where listing_id=l.id and shop_id=s.id and owner_id=actor for update;
  if not found then raise exception 'Inventory is not initialized for this Shop product.' using errcode='23514'; end if;
  if p_change is null then
    return jsonb_build_object('listingId',i.listing_id,'shopId',i.shop_id,'onHandQuantity',i.on_hand_quantity,
      'reservedQuantity',i.reserved_quantity,'availableQuantity',i.available_quantity,'lowStockThreshold',i.low_stock_threshold,
      'revision',i.revision,'updatedAt',i.updated_at,'listingStatus',l.status);
  end if;
  if jsonb_typeof(p_change) is distinct from 'object' or pg_column_size(p_change)>1024
    or (select array_agg(key order by key) from jsonb_object_keys(p_change) key)
       is distinct from array['actionId','delta','expectedRevision']::text[]
    or jsonb_typeof(p_change->'actionId') is distinct from 'string'
    or jsonb_typeof(p_change->'delta') is distinct from 'number'
    or jsonb_typeof(p_change->'expectedRevision') is distinct from 'number'
    or (p_change->>'delta')::numeric<>trunc((p_change->>'delta')::numeric)
    or (p_change->>'expectedRevision')::numeric<>trunc((p_change->>'expectedRevision')::numeric)
    or (p_change->>'delta')::numeric not between -1000000 and 1000000
    or (p_change->>'delta')::numeric=0
    or (p_change->>'expectedRevision')::numeric not between 1 and 9007199254740991
    or p_change->>'actionId' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  then raise exception 'Valid inventory adjustment required.' using errcode='23514'; end if;
  v_action_id:=(p_change->>'actionId')::uuid;
  delta_value:=(p_change->>'delta')::integer;
  expected_revision:=(p_change->>'expectedRevision')::bigint;
  select adjustment.* into prior from marketplace_private.shop_inventory_adjustments adjustment
    where adjustment.inventory_listing_id=i.listing_id and adjustment.action_id=v_action_id;
  if found then
    -- Old manual rows have no trustworthy original revision. Never invent it.
    if prior.reason is distinct from 'manual_adjustment' or prior.actor_id is distinct from actor
      or prior.delta is distinct from delta_value or prior.expected_revision is distinct from expected_revision then
      raise exception 'Inventory adjustment action conflict. Reload inventory.' using errcode='23505';
    end if;
    return jsonb_build_object('listingId',i.listing_id,'shopId',i.shop_id,'onHandQuantity',i.on_hand_quantity,
      'reservedQuantity',i.reserved_quantity,'availableQuantity',i.available_quantity,
      'lowStockThreshold',i.low_stock_threshold,'revision',i.revision,'idempotent',true,'updatedAt',i.updated_at,'listingStatus',l.status);
  end if;
  if l.archived_at is not null or l.status='moderated' then
    raise exception 'Archived or removed products cannot be adjusted.' using errcode='42501';
  end if;
  if i.revision<>expected_revision then raise exception 'Inventory changed. Reload before saving.' using errcode='40001'; end if;
  next_on_hand:=i.on_hand_quantity+delta_value;
  if next_on_hand<i.reserved_quantity then
    raise exception 'Inventory cannot be reduced below reserved quantity.' using errcode='23514';
  end if;
  update marketplace_private.shop_inventory
   set on_hand_quantity=next_on_hand, revision=revision+1, updated_at=clock_timestamp()
   where listing_id=i.listing_id
   returning * into i;
  insert into marketplace_private.shop_inventory_adjustments(
    inventory_listing_id,listing_id,shop_id,actor_id,action_id,reason,delta,before_on_hand_quantity,after_on_hand_quantity,expected_revision
  ) values(i.listing_id,i.listing_id,i.shop_id,actor,v_action_id,'manual_adjustment',delta_value,
    i.on_hand_quantity-delta_value,i.on_hand_quantity,expected_revision);
  -- Only a trusted natural sell-out may reopen. The publication trigger also
  -- independently checks the private provenance and the fresh bound ledger.
  if l.status='sold' and i.natural_sold_out_order_id is not null and i.available_quantity>0 then
    if l.published_at is null or l.reserved_order_id is not null or i.reserved_quantity<>0
      or marketplace_private.admin_transaction_restricted(actor)
      or exists(select 1 from public.orders o where o.listing_id=l.id and (o.holds_listing or o.lifecycle_status='open')) then
      raise exception 'Product cannot be reopened while restricted or reserved.' using errcode='42501';
    end if;
    update public.listings set status='available' where id=l.id returning * into l;
    if not found or l.status<>'available' then
      raise exception 'Inventory restock could not reopen product.' using errcode='23514';
    end if;
    update marketplace_private.shop_inventory set natural_sold_out_order_id=null
      where listing_id=i.listing_id returning * into i;
  end if;
  return jsonb_build_object('listingId',i.listing_id,'shopId',i.shop_id,'onHandQuantity',i.on_hand_quantity,
    'reservedQuantity',i.reserved_quantity,'availableQuantity',i.available_quantity,'lowStockThreshold',i.low_stock_threshold,
    'revision',i.revision,'idempotent',false,'updatedAt',i.updated_at,'listingStatus',l.status);
end;$$;

revoke all on function public.marketplace_shop_inventory(uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_shop_inventory(uuid,jsonb) to authenticated;
revoke all on function marketplace_private.protect_listing_publication(), marketplace_private.settle_shop_inventory_order(uuid,text) from public,anon,authenticated,service_role;
notify pgrst,'reload schema';
commit;
