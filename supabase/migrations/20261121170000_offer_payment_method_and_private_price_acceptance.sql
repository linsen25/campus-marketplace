-- Preserve the provider-payment boundary while recording an external method.
-- Legacy Offers intentionally remain method-less.
begin;

do $patch$
declare old_definition text; new_definition text;
begin
  select pg_get_functiondef('marketplace_private.validate_offer_terms(jsonb,timestamptz)'::regprocedure)
    into old_definition;
  if old_definition is null
     or strpos(old_definition, $oldkeys$keys:=array['item_amount_cents','fulfillment','note','payment_mode','payment_mode_version'];$oldkeys$)=0
     or strpos(old_definition, $oldmodes$not in('uu_pay','external','in_person','interac_etransfer')$oldmodes$)=0 then
    raise exception 'Reviewed Offer payment validator is not installed.' using errcode='P0001';
  end if;
  new_definition := replace(old_definition,
    $oldmodes$v->>'payment_mode' not in('uu_pay','external','in_person','interac_etransfer')$oldmodes$,
    $newmodes$v->>'payment_mode' not in('uu_pay','external')$newmodes$) ;
  new_definition := replace(new_definition,
    $oldkeys$keys:=array['item_amount_cents','fulfillment','note','payment_mode','payment_mode_version'];$oldkeys$,
    $newkeys$if v ? 'payment_method' and (jsonb_typeof(v->'payment_method') is distinct from 'string' or ((v->>'payment_mode'='uu_pay' and v->>'payment_method'<>'uu_pay') or (v->>'payment_mode'='external' and v->>'payment_method' not in('in_person','interac_etransfer')))) then raise exception 'Invalid payment method.' using errcode='23514';end if; keys:=array['item_amount_cents','fulfillment','note','payment_mode','payment_mode_version','payment_method'];$newkeys$);
  execute new_definition;
end;
$patch$;

-- A negotiated Offer price is private. Listing state/material is still checked;
-- the old current-price comparison is deliberately not part of Accept eligibility.
create or replace function marketplace_private.offer_accept_eligibility(r public.order_requests)
returns text language plpgsql volatile security definer set search_path='' as $$
declare l public.listings;
begin
 if r.protocol_version<>2 or r.status<>'active' then return 'offer_not_active';end if;
 if r.offer_terms->>'fulfillment'='on_campus' and (r.offer_terms->>'scheduled_at')::timestamptz<=clock_timestamp() then return 'offer_expired';end if;
 select * into l from public.listings where id=r.listing_id;
 if l.id is null or l.published_at is null or l.status<>'available' then return 'listing_unavailable';end if;
 if r.offer_terms is null or r.listing_material_hash_at_offer is null
    or r.listing_material_hash_at_offer is distinct from marketplace_private.listing_media_material_hash(l.id)
 then return 'listing_changed';end if;
 return null;
end;$$;

revoke all on function marketplace_private.offer_accept_eligibility(public.order_requests)
  from public, anon, authenticated, service_role;
commit;
