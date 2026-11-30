-- External Meetup completion changes an Order and its reserved Listing in one
-- seller-authorized RPC transaction. The existing inventory trigger recognizes
-- paid protected Orders and the legacy mutual-attestation External flow, but
-- not the newer Seller-redeemed QR/code authorization.
--
-- This migration preserves both existing paths and adds only the exact
-- External/on-campus V2 completion fact produced by
-- marketplace_verify_handoff(). It does not grant table access or relax RLS.
begin;

create or replace function marketplace_private.protect_listing_inventory()
returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' and old.status='pending' and new.status='sold' then
 if new.reserved_order_id is not null or
 (to_jsonb(new)-array['status','reserved_order_id','updated_at','search_text']) is distinct from(to_jsonb(old)-array['status','reserved_order_id','updated_at','search_text'])
 or not exists(
   select 1
   from public.orders o
   where o.id=old.reserved_order_id
     and o.order_protocol_version=2
     and o.listing_id=old.id
     and o.lifecycle_status='completed'
     and not o.holds_listing
     and (
       (o.payment_status='paid' and o.payout_status='eligible')
       or (
         marketplace_private.payment_mode(o.terms_snapshot->'terms')='external'
         and exists(
           select 1
           from marketplace_private.external_exchanges e
           where e.order_id=o.id
             and e.buyer_confirmed_at is not null
             and e.seller_confirmed_at is not null
             and e.disputed_at is null
         )
       )
       or (
         marketplace_private.payment_mode(o.terms_snapshot->'terms')='external'
         and o.terms_snapshot->'terms'->>'fulfillment'='on_campus'
         and auth.uid() is not distinct from o.seller_id
         and exists(
           select 1
           from marketplace_private.handoff_authorizations a
           where a.order_id=o.id
             and a.redeemed_at=o.reservation_ended_at
             and a.verified_by=o.seller_id
             and a.verification_command is not null
         )
       )
     )
 ) then
   raise exception 'Completed protected V2 transaction required.' using errcode='42501';
 end if;
 return new;
 end if;

 if tg_op<>'DELETE' and (new.status='pending' or old.status='pending') then
  if new.status='pending' then
   if old.reserved_order_id is not null and new.reserved_order_id is distinct from old.reserved_order_id
    or not exists(select 1 from public.orders o where o.id=new.reserved_order_id and o.order_protocol_version=2
    and o.listing_id=new.id and o.seller_id=new.seller_id and o.holds_listing and o.lifecycle_status='open')
    then raise exception 'Server V2 winner required.' using errcode='42501';end if;
   return new;
  end if;
  if new.status<>'available' or new.reserved_order_id is not null
   or exists(select 1 from public.orders where id=old.reserved_order_id and holds_listing)
   then raise exception 'Server V2 release required.' using errcode='42501';end if;
  return new;
 end if;
 if tg_op='DELETE' then
    if old.reserved_order_id is not null then raise exception 'Reserved inventory cannot be deleted.' using errcode='23514'; end if;
    return old;
 end if;
 -- Stored generated columns are unset in NEW during BEFORE triggers.
 if old.reserved_order_id is not null and (to_jsonb(new)-array['status','reserved_order_id','updated_at','search_text'])
    is distinct from (to_jsonb(old)-array['status','reserved_order_id','updated_at','search_text']) then
    raise exception 'Reserved inventory cannot be edited.' using errcode='23514'; end if;
 if new.status='reserved' then
    if not exists(select 1 from public.orders o where o.id=new.reserved_order_id and o.listing_id=new.id
      and o.holds_listing and o.lifecycle_status='open' and o.seller_id=new.seller_id) then
      raise exception 'Server Order inventory claim required.' using errcode='23514'; end if;
    if old.reserved_order_id is not null and new.reserved_order_id<>old.reserved_order_id then
      raise exception 'Cannot reassign a reservation.' using errcode='23514'; end if;
 elsif old.reserved_order_id is not null then
    if new.status<>'available' or new.reserved_order_id is not null or exists(select 1 from public.orders where id=old.reserved_order_id and holds_listing) then
      raise exception 'Server reservation release required.' using errcode='23514'; end if;
 elsif new.reserved_order_id is not null then raise exception 'Invalid inventory pointer.' using errcode='23514'; end if;
 return new;
end;
$$;

revoke all on function marketplace_private.protect_listing_inventory()
  from public, anon, authenticated, service_role;

commit;
