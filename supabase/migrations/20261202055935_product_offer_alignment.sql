-- Product defaults only. Do not rewrite previous listings, imports or Order snapshots.
-- Apply AFTER the tested Shared Agreement / Offer Delivery contract migrations.
do $baseline$
declare x record;
begin
 for x in select * from (values
 ('public.marketplace_create_shop_listing(jsonb,uuid)','d354ed43574765013e80d194254b817a'),
 ('public.marketplace_create_listing_import_batch(text,uuid,jsonb)','55a16931a688321503e682fd42d705f8'),
 ('public.marketplace_create_shop_listing_import_batch(text,uuid,jsonb)','0d78a0acb6a609efabf52cc23ba9a361'),
 ('marketplace_private.public_shop_product(public.listings)','da10cacd6a7c4dff1fbdbf006c2271ca'),
 ('marketplace_private.guard_resale_edit_integrity()','20306df8203d321832642f434cc830d2'),
 ('marketplace_private.guard_shop_product()','64f9b5f35346b0323f82f0a9038e1c84')
 ) v(signature,hash) loop
 if md5(pg_get_functiondef(to_regprocedure(x.signature))) is distinct from x.hash then raise exception 'Product alignment baseline mismatch: %',x.signature;end if;
 end loop;
end;$baseline$;
alter table public.listings add column preferred_delivery_method text;
alter table public.listings add constraint listings_preferred_delivery_method_check check (preferred_delivery_method is null or (preferred_fulfillment='DELIVERY' and preferred_delivery_method in ('courier','seller_delivery')));
-- Same column-scoped privileges as existing public listing defaults; no RLS changes.
grant select(preferred_delivery_method) on public.listings to anon,authenticated;
grant insert(preferred_delivery_method),update(preferred_delivery_method) on public.listings to authenticated;
create function marketplace_private.guard_listing_delivery_defaults() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='UPDATE' then
  if row(new.preferred_fulfillment,new.preferred_payment_mode,new.preferred_delivery_method,new.estimated_delivery_fee_cents) is not distinct from row(old.preferred_fulfillment,old.preferred_payment_mode,old.preferred_delivery_method,old.estimated_delivery_fee_cents) then return new;end if;
  if old.status<>'available' then raise exception 'Only available Listing preferences may change.' using errcode='23514';end if;
 end if;
 if new.preferred_fulfillment='DELIVERY' and (new.preferred_payment_mode is distinct from 'uu_pay' or new.preferred_delivery_method is null or new.preferred_delivery_method not in ('courier','seller_delivery')) then
  raise exception 'Delivery requires UU Pay and a preferred delivery method.' using errcode='23514';
 end if;
 return new;
end;$$;
revoke all on function marketplace_private.guard_listing_delivery_defaults() from public,anon,authenticated,service_role;
create trigger listings_delivery_defaults_guard before insert or update of preferred_fulfillment,preferred_payment_mode,preferred_delivery_method,estimated_delivery_fee_cents on public.listings for each row execute function marketplace_private.guard_listing_delivery_defaults();
-- Patch only reviewed definitions, retaining ACLs, owner, SECURITY DEFINER and inventory behavior.
do $patch$
declare d text; old text; a text; b text; x record;
begin
 d:=pg_get_functiondef(to_regprocedure('public.marketplace_create_shop_listing(jsonb,uuid)'));
 a:=$a$'meeting_location_detail','estimated_delivery_fee_cents'];$a$; b:=$b$'meeting_location_detail','estimated_delivery_fee_cents','preferred_delivery_method'];$b$;
 if (length(d)-length(replace(d,a,'')))/length(a)<>1 then raise exception 'Product alignment anchor mismatch: public.marketplace_create_shop_listing(jsonb,uuid)';end if;
 d:=replace(d,a,b);
 a:=$a$'meeting_place_id','meeting_location_detail'] loop$a$; b:=$b$'meeting_place_id','meeting_location_detail','preferred_delivery_method'] loop$b$;
 if (length(d)-length(replace(d,a,'')))/length(a)<>1 then raise exception 'Product alignment anchor mismatch: public.marketplace_create_shop_listing(jsonb,uuid)';end if;
 d:=replace(d,a,b);
 a:=$a$v.preferred_payment_mode not in('uu_pay','interac_etransfer')$a$; b:=$b$v.preferred_payment_mode<>'uu_pay'$b$;
 if (length(d)-length(replace(d,a,'')))/length(a)<>1 then raise exception 'Product alignment anchor mismatch: public.marketplace_create_shop_listing(jsonb,uuid)';end if;
 d:=replace(d,a,b);
 a:=$a$meeting_location_detail,estimated_delivery_fee_cents)$a$; b:=$b$meeting_location_detail,estimated_delivery_fee_cents,preferred_delivery_method)$b$;
 if (length(d)-length(replace(d,a,'')))/length(a)<>1 then raise exception 'Product alignment anchor mismatch: public.marketplace_create_shop_listing(jsonb,uuid)';end if;
 d:=replace(d,a,b);
 a:=$a$v.meeting_location_detail,v.estimated_delivery_fee_cents) on conflict$a$; b:=$b$v.meeting_location_detail,v.estimated_delivery_fee_cents,v.preferred_delivery_method) on conflict$b$;
 if (length(d)-length(replace(d,a,'')))/length(a)<>1 then raise exception 'Product alignment anchor mismatch: public.marketplace_create_shop_listing(jsonb,uuid)';end if;
 d:=replace(d,a,b);
 execute d;
 d:=pg_get_functiondef(to_regprocedure('public.marketplace_create_listing_import_batch(text,uuid,jsonb)'));
 a:=$a$'fulfillment','paymentMethod','pickupArea','estimatedDeliveryFeeCents','imageUrls'$a$; b:=$b$'fulfillment','paymentMethod','pickupArea','estimatedDeliveryFeeCents','deliveryMethod','imageUrls'$b$;
 if (length(d)-length(replace(d,a,'')))/length(a)<>1 then raise exception 'Product alignment anchor mismatch: public.marketplace_create_listing_import_batch(text,uuid,jsonb)';end if;
 d:=replace(d,a,b);
 a:=$a$'fulfillment','paymentMethod','estimatedDeliveryFeeCents','imageUrls']$a$; b:=$b$'fulfillment','paymentMethod','estimatedDeliveryFeeCents','deliveryMethod','imageUrls']$b$;
 if (length(d)-length(replace(d,a,'')))/length(a)<>1 then raise exception 'Product alignment anchor mismatch: public.marketplace_create_listing_import_batch(text,uuid,jsonb)';end if;
 d:=replace(d,a,b);
 a:=$a$or row_input->>'paymentMethod' not in ('interac_etransfer','uu_pay')$a$; b:=$b$or row_input->>'paymentMethod' is distinct from 'uu_pay'
      or jsonb_typeof(row_input->'deliveryMethod') is distinct from 'string'
      or row_input->>'deliveryMethod' not in ('courier','seller_delivery')$b$;
 if (length(d)-length(replace(d,a,'')))/length(a)<>1 then raise exception 'Product alignment anchor mismatch: public.marketplace_create_listing_import_batch(text,uuid,jsonb)';end if;
 d:=replace(d,a,b);
 execute d;
 d:=pg_get_functiondef(to_regprocedure('marketplace_private.public_shop_product(public.listings)'));
 a:=$a$jsonb_build_object('label',p_listing.meeting_location)$a$; b:=$b$jsonb_strip_nulls(jsonb_build_object('label',p_listing.meeting_location,'provider',case when p_listing.meeting_location_provider='google' then p_listing.meeting_location_provider end,'placeId',case when p_listing.meeting_location_provider='google' then p_listing.meeting_place_id end))$b$;
 if (length(d)-length(replace(d,a,'')))/length(a)<>1 then raise exception 'Product alignment anchor mismatch: marketplace_private.public_shop_product(public.listings)';end if;
 d:=replace(d,a,b);
 a:=$a$'estimatedDeliveryFeeCents',p_listing.estimated_delivery_fee_cents,$a$; b:=$b$'preferredDeliveryMethod',p_listing.preferred_delivery_method,'estimatedDeliveryFeeCents',p_listing.estimated_delivery_fee_cents,$b$;
 if (length(d)-length(replace(d,a,'')))/length(a)<>1 then raise exception 'Product alignment anchor mismatch: marketplace_private.public_shop_product(public.listings)';end if;
 d:=replace(d,a,b);
 execute d;
 d:=pg_get_functiondef(to_regprocedure('marketplace_private.guard_resale_edit_integrity()'));
 a:=$a$new.estimated_delivery_fee_cents$a$; b:=$b$new.estimated_delivery_fee_cents, new.preferred_delivery_method$b$;
 if (length(d)-length(replace(d,a,'')))/length(a)<>2 then raise exception 'Product alignment anchor mismatch: marketplace_private.guard_resale_edit_integrity()';end if;
 d:=replace(d,a,b);
 a:=$a$old.estimated_delivery_fee_cents$a$; b:=$b$old.estimated_delivery_fee_cents, old.preferred_delivery_method$b$;
 if (length(d)-length(replace(d,a,'')))/length(a)<>2 then raise exception 'Product alignment anchor mismatch: marketplace_private.guard_resale_edit_integrity()';end if;
 d:=replace(d,a,b);
 execute d;
end;$patch$;

-- First-offer defaults only; compared Offer snapshots remain authoritative.
do $comparison$
declare d text; a text:=$a$baseline:=coalesce(basis.offer_terms, prior.offer_terms,jsonb_build_object('item_amount_cents',l.price_cents,'payment_mode',l.preferred_payment_mode,'fulfillment',case when l.preferred_fulfillment='DELIVERY' then 'delivery' else 'on_campus' end));$a$; b text:=$b$baseline:=coalesce(basis.offer_terms, prior.offer_terms,jsonb_strip_nulls(jsonb_build_object('item_amount_cents',l.price_cents,'payment_mode',case when l.preferred_fulfillment='DELIVERY' or l.preferred_payment_mode='uu_pay' then 'uu_pay' else 'external' end,'payment_method',case when l.preferred_fulfillment='DELIVERY' or l.preferred_payment_mode='uu_pay' then 'uu_pay' when l.preferred_payment_mode in ('in_person','interac_etransfer') then l.preferred_payment_mode end,'fulfillment',case when l.preferred_fulfillment='DELIVERY' then 'delivery' else 'on_campus' end)||case when l.preferred_fulfillment='DELIVERY' then jsonb_build_object('delivery_method',l.preferred_delivery_method,'delivery_fee_cents',l.estimated_delivery_fee_cents) else jsonb_build_object('meetup_location',l.meeting_location,'meeting_location_detail',l.meeting_location_detail) end));$b$;
begin
 d:=pg_get_functiondef(to_regprocedure('marketplace_private.mutate_offer_revision(text,uuid,jsonb,uuid,text,uuid,text)'));
 if (length(d)-length(replace(d,a,'')))/length(a)<>1 then raise exception 'Offer comparison baseline anchor mismatch';end if;
 execute replace(d,a,b);
end;$comparison$;
