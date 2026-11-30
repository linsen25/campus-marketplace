-- Shop product transactions remain one physical unit per accepted V2 Order.
-- This migration makes that unit a durable reservation, then settles it from
-- the authoritative Order terminal transition.  Resale never creates a row
-- here and continues using the existing Listing reservation path unchanged.
begin;

create table marketplace_private.shop_inventory_order_reservations (
  order_id uuid primary key references public.orders(id) on delete restrict,
  listing_id uuid not null references public.listings(id) on delete restrict,
  shop_id uuid not null references public.shops(id) on delete restrict,
  owner_id uuid not null references public.profiles(id) on delete restrict,
  quantity integer not null default 1 check (quantity = 1),
  state text not null check (state in ('reserved','released','sold')),
  reserved_at timestamptz not null default clock_timestamp(),
  released_at timestamptz,
  sold_at timestamptz,
  check (
    (state = 'reserved' and released_at is null and sold_at is null)
    or (state = 'released' and released_at is not null and sold_at is null)
    or (state = 'sold' and sold_at is not null and released_at is null)
  )
);

create index shop_inventory_order_reservations_listing_state
  on marketplace_private.shop_inventory_order_reservations(listing_id, state);

alter table marketplace_private.shop_inventory_order_reservations enable row level security;
revoke all on marketplace_private.shop_inventory_order_reservations
  from public, anon, authenticated, service_role;

alter table marketplace_private.shop_inventory_adjustments
  drop constraint shop_inventory_adjustments_reason_check;
alter table marketplace_private.shop_inventory_adjustments
  add constraint shop_inventory_adjustments_reason_check
  check (reason in (
    'initial_backfill',
    'creation_initialization',
    'manual_adjustment',
    'import_initialization',
    'order_completion'
  ));

create function marketplace_private.reserve_shop_inventory_for_order(p_order_id uuid)
returns void
language plpgsql security definer set search_path='' as $$
declare
  o public.orders;
  l public.listings;
  i marketplace_private.shop_inventory;
begin
  select * into o from public.orders where id=p_order_id for key share;
  if not found then
    raise exception 'Shop Order required.' using errcode='23514';
  end if;
  select * into l from public.listings where id=o.listing_id for update;
  if not found or l.listing_channel <> 'shop' or l.seller_id is distinct from o.seller_id
    or o.buyer_id = o.seller_id or o.lifecycle_status <> 'open' or not o.holds_listing then
    raise exception 'Canonical Shop Order required.' using errcode='23514';
  end if;
  select * into i from marketplace_private.shop_inventory
   where listing_id=l.id and owner_id=l.seller_id for update;
  if not found then
    raise exception 'Shop inventory is not initialized.' using errcode='23514';
  end if;
  if exists(
    select 1 from marketplace_private.shop_inventory_order_reservations
     where order_id=o.id
  ) then
    return;
  end if;
  update marketplace_private.shop_inventory
     set reserved_quantity=reserved_quantity+1,
         revision=revision+1,
         updated_at=clock_timestamp()
   where listing_id=i.listing_id
     and available_quantity >= 1
   returning * into i;
  if not found then
    raise exception 'Shop product is out of stock.' using errcode='23514';
  end if;
  insert into marketplace_private.shop_inventory_order_reservations(
    order_id,listing_id,shop_id,owner_id,quantity,state
  ) values(o.id,i.listing_id,i.shop_id,i.owner_id,1,'reserved');
end;
$$;

create function marketplace_private.settle_shop_inventory_order(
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

create function marketplace_private.reserve_shop_inventory_after_order_insert()
returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.order_protocol_version=2
     and new.listing_snapshot->>'listingChannel'='shop' then
    perform marketplace_private.reserve_shop_inventory_for_order(new.id);
  end if;
  return new;
end;
$$;

create function marketplace_private.settle_shop_inventory_after_order_terminal()
returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if old.order_protocol_version<>2 or old.lifecycle_status <> 'open'
     or new.lifecycle_status is not distinct from old.lifecycle_status then
    return new;
  end if;
  if new.lifecycle_status='completed' then
    perform marketplace_private.settle_shop_inventory_order(new.id,'completed');
  elsif new.lifecycle_status in ('cancelled','expired') then
    perform marketplace_private.settle_shop_inventory_order(new.id,'released');
  end if;
  return new;
end;
$$;

create trigger b15_reserve_shop_inventory
after insert on public.orders
for each row execute function marketplace_private.reserve_shop_inventory_after_order_insert();

create trigger orders_shop_inventory_terminal
after update of lifecycle_status on public.orders
for each row execute function marketplace_private.settle_shop_inventory_after_order_terminal();

-- Preserve the existing protection rules, but let the terminal trigger above
-- choose available versus sold for a Shop product with remaining stock.
create or replace function marketplace_private.settle_order_protection(p_listing uuid)
returns void
language plpgsql security definer set search_path='' as $$
declare o public.orders; p marketplace_private.order_protection; t timestamptz;
begin
  perform 1 from public.listings where id=p_listing for update;
  select * into o from public.orders where listing_id=p_listing and holds_listing
    and order_protocol_version=2 for update;
  if o.id is null or o.lifecycle_status<>'open' or o.payment_status<>'paid' then return; end if;
  select * into p from marketplace_private.order_protection where order_id=o.id for update;
  t:=clock_timestamp();
  if p.order_id is null or p.completed_at is not null
    or p.buyer_confirmed_at is null or p.release_eligible_at is null
    or p.release_eligible_at>t
    or exists(select 1 from marketplace_private.protection_cases where order_id=o.id)
    or exists(select 1 from marketplace_private.order_refund_operations
      where order_id=o.id and state in('prepared','in_flight','reconciling')) then return; end if;
  update marketplace_private.order_protection set completed_at=t where order_id=o.id;
  update public.orders set lifecycle_status='completed',holds_listing=false,payout_status='eligible',
    fulfillment_status='fulfilled',reservation_ended_at=t,updated_at=t where id=o.id;
  if not exists(select 1 from marketplace_private.shop_inventory_order_reservations where order_id=o.id) then
    update public.listings set status='sold',reserved_order_id=null where id=o.listing_id and reserved_order_id=o.id;
  end if;
end;
$$;

create or replace function public.marketplace_confirm_external_exchange(
  p_order_id uuid,p_client_action_id uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare o public.orders;e marketplace_private.external_exchanges;t timestamptz;
begin
 if p_client_action_id is null then raise exception 'Action UUID required.' using errcode='23514';end if;
 perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||'order_flow'||p_client_action_id::text,0));
 o:=marketplace_private.lock_order_participant(p_order_id);
 if marketplace_private.payment_mode(o.terms_snapshot->'terms')<>'external' then raise exception 'External Meeting required.' using errcode='23514';end if;
 if marketplace_private.external_meetup_handoff_eligible(o) then
   raise exception 'Seller handoff verification is required for this exchange.' using errcode='23514';
 end if;
 perform marketplace_private.settle_order_meetup(o.listing_id);
 select * into o from public.orders where id=p_order_id for update;
 perform marketplace_private.record_order_flow_command(o,'confirm_external',p_client_action_id,o.id::text);
 select * into strict e from marketplace_private.external_exchanges where order_id=o.id for update;
 if (auth.uid()=o.buyer_id and e.buyer_confirmed_at is not null) or (auth.uid()=o.seller_id and e.seller_confirmed_at is not null) then return public.marketplace_external_exchange(o.id);end if;
 if o.lifecycle_status<>'open' or not o.holds_listing or e.disputed_at is not null or not marketplace_private.order_agreement_ready(o.id) then raise exception 'Exchange confirmation unavailable.' using errcode='23505';end if;
 if o.terms_snapshot->'terms'->>'payment_mode'='interac_etransfer'
    and not exists (select 1 from marketplace_private.interac_payment_confirmations p where p.order_id=o.id and p.buyer_reported_at is not null and p.seller_received_at is not null) then
    raise exception 'Seller receipt confirmation required before Interac exchange.' using errcode='23514';
 end if;
 perform marketplace_private.assert_order_progression(o);t:=clock_timestamp();
 if auth.uid()=o.buyer_id then update marketplace_private.external_exchanges set buyer_confirmed_at=t where order_id=o.id;
 else update marketplace_private.external_exchanges set seller_confirmed_at=t where order_id=o.id;end if;
 perform marketplace_private.emit_order_domain_event(o,case when auth.uid()=o.buyer_id then 'external_exchange_buyer_confirmed' else 'external_exchange_seller_confirmed' end,t,auth.uid());
 select * into e from marketplace_private.external_exchanges where order_id=o.id;
 if e.buyer_confirmed_at is not null and e.seller_confirmed_at is not null then
   update public.orders set lifecycle_status='completed',holds_listing=false,fulfillment_status='fulfilled',reservation_ended_at=t,updated_at=t where id=o.id;
   if not exists(select 1 from marketplace_private.shop_inventory_order_reservations where order_id=o.id) then
     update public.listings set status='sold',reserved_order_id=null where id=o.listing_id and reserved_order_id=o.id;
   end if;
   perform marketplace_private.emit_order_domain_event(o,'external_exchange_completed',t);
 end if;
 return public.marketplace_external_exchange(o.id);
end;
$$;

-- Existing QR/code verification keeps all of its credential validation.  Only
-- the final Listing write is delegated to the terminal Shop inventory trigger.
create or replace function public.marketplace_verify_handoff(
  p_order_id uuid,p_channel text,p_credential text,p_client_action_id uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare o public.orders; a marketplace_private.handoff_authorizations; key bytea;
  digest bytea; t timestamptz; fails integer; external_meetup boolean; interac boolean;
begin
  if auth.uid() is null or not coalesce(marketplace_private.is_verified_user(),false) then raise exception 'Verified Seller required.' using errcode='42501'; end if;
  if p_client_action_id is null or p_channel is null or p_channel not in('qr','code') or p_credential is null
     or (p_channel='code' and p_credential !~ '^[0-9]{6}$') or (p_channel='qr' and p_credential !~ '^[0-9a-f]{64}$') then
    raise exception 'Valid verification channel and command required.' using errcode='23514'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||'handoff'||p_client_action_id::text,0));
  select * into o from public.orders where id=p_order_id;
  if o.id is null or o.seller_id is distinct from auth.uid() then raise exception 'Actual Seller required.' using errcode='42501'; end if;
  if exists(select 1 from marketplace_private.handoff_authorizations where verified_by=auth.uid() and verification_command=p_client_action_id and order_id<>o.id) then raise exception 'Command reused.' using errcode='23505'; end if;
  perform 1 from public.listings where id=o.listing_id for update;
  select * into o from public.orders where id=p_order_id for update;
  select * into a from marketplace_private.handoff_authorizations where order_id=o.id for update;
  if a.order_id is null then raise exception 'Open handoff authorization required.' using errcode='23505'; end if;
  select secret into key from marketplace_private.handoff_key where singleton;
  digest:=extensions.hmac(convert_to(a.id::text||':'||p_channel||':'||p_credential,'UTF8'),key,'sha256');
  if a.redeemed_at is not null then
    if a.verified_by=auth.uid() and a.verification_command=p_client_action_id and digest=(case when p_channel='qr' then a.qr_digest else a.code_digest end) then
      return jsonb_build_object('verified',true,'confirmedAt',a.redeemed_at);
    end if;
    return jsonb_build_object('verified',false,'errorCode','handoff_already_redeemed');
  end if;
  perform marketplace_private.assert_order_progression(o);
  external_meetup := marketplace_private.external_meetup_handoff_eligible(o);
  if not marketplace_private.handoff_authorization_eligible(o) then raise exception 'Handoff authorization unavailable.' using errcode='23514'; end if;
  interac := o.terms_snapshot->'terms'->>'payment_mode'='interac_etransfer' or o.terms_snapshot->'terms'->>'payment_method'='interac_etransfer';
  if external_meetup and interac and not exists(select 1 from marketplace_private.interac_payment_confirmations p where p.order_id=o.id and p.buyer_reported_at is not null and p.seller_received_at is not null) then
    raise exception 'Seller receipt confirmation required before Interac handoff.' using errcode='23514'; end if;
  if o.terms_snapshot->'terms'->>'delivery_method'='seller_delivery' and not external_meetup
     and not exists(select 1 from marketplace_private.seller_delivery_starts where order_id=o.id) then
    raise exception 'Start Seller Delivery before handoff.' using errcode='23505'; end if;
  t:=clock_timestamp();
  if p_channel='code' and a.numeric_locked_until>t then return jsonb_build_object('verified',false,'errorCode','numeric_temporarily_locked','retryAt',a.numeric_locked_until); end if;
  if digest is distinct from (case when p_channel='qr' then a.qr_digest else a.code_digest end) then
    if p_channel='code' then
      fails:=case when a.numeric_window_started_at is null or a.numeric_window_started_at<t-interval '10 minutes' then 1 else a.numeric_failures+1 end;
      update marketplace_private.handoff_authorizations set numeric_failures=fails,numeric_window_started_at=case when fails=1 then t else numeric_window_started_at end,numeric_locked_until=case when fails>=5 then t+interval '15 minutes' else null end where order_id=o.id;
    end if;
    return jsonb_build_object('verified',false,'errorCode','invalid_handoff_credential');
  end if;
  if p_channel='qr' and (a.qr_expires_at is null or a.qr_expires_at<t) then return jsonb_build_object('verified',false,'errorCode','qr_expired'); end if;
  update marketplace_private.handoff_authorizations set redeemed_at=t,verified_by=auth.uid(),verification_command=p_client_action_id,numeric_failures=0,numeric_window_started_at=null,numeric_locked_until=null where order_id=o.id;
  perform marketplace_private.emit_order_domain_event(o,'handoff_confirmed',t,auth.uid());
  if external_meetup then
    update public.orders set lifecycle_status='completed',holds_listing=false,fulfillment_status='fulfilled',reservation_ended_at=t,updated_at=t where id=o.id and lifecycle_status='open';
    if not exists(select 1 from marketplace_private.shop_inventory_order_reservations where order_id=o.id) then
      update public.listings set status='sold',reserved_order_id=null where id=o.listing_id and reserved_order_id=o.id;
    end if;
    perform marketplace_private.emit_order_domain_event(o,'external_exchange_completed',t,auth.uid());
    perform marketplace_private.emit_order_domain_event(o,'order_completed',t,auth.uid());
  else
    perform marketplace_private.begin_order_protection(o,'handoff',t);
  end if;
  return jsonb_build_object('verified',true,'confirmedAt',t);
end;
$$;

revoke all on function marketplace_private.reserve_shop_inventory_for_order(uuid),
  marketplace_private.settle_shop_inventory_order(uuid,text),
  marketplace_private.reserve_shop_inventory_after_order_insert(),
  marketplace_private.settle_shop_inventory_after_order_terminal()
  from public, anon, authenticated, service_role;
revoke all on function public.marketplace_confirm_external_exchange(uuid,uuid),
  public.marketplace_verify_handoff(uuid,text,text,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.marketplace_confirm_external_exchange(uuid,uuid),
  public.marketplace_verify_handoff(uuid,text,text,uuid) to authenticated;

-- Shop transaction admission is intentionally explicit.  This migration is
-- the deployment boundary that makes the already-authorized Shop flow live.
update marketplace_private.shop_transaction_admission
   set enabled=true
 where singleton and enabled is distinct from true;

notify pgrst,'reload schema';
commit;
