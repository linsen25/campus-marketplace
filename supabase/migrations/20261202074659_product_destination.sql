-- UU optional product Destination. Review candidate: do not push until isolated tests pass.
-- Full street / Place ID / unit are private. Only coarse region and opaque reference live on listings.
do $fence$
declare x record;
begin
 for x in select * from (values
 ('public.marketplace_create_shop_listing(jsonb,uuid)','72e743e6f41c0ef51b8b764b72ab44eb'),
 ('public.marketplace_create_listing_import_batch(text,uuid,jsonb)','3b50de129a49707bf1a85666eb85c478'),
 ('public.marketplace_create_shop_listing_import_batch(text,uuid,jsonb)','0d78a0acb6a609efabf52cc23ba9a361'),
 ('public.marketplace_claim_listing_import_row(uuid,integer)','098fa04a9dc493e7c259208ce856d54e'),
 ('marketplace_private.public_shop_product(public.listings)','922c776a80e25676e2d0a101d96fc740'),
 ('marketplace_private.guard_resale_edit_integrity()','5b268577bdbf671e1a4ecd235cf29bfd'),
 ('marketplace_private.guard_shop_product()','64f9b5f35346b0323f82f0a9038e1c84'),
 ('marketplace_private.guard_resale_import_action()','2e4348e6c025949a5be9c91260a26d61'),
 ('marketplace_private.normalize_delivery_area(jsonb)','2d142f86da6ef53a18ac53206450acb0'),
 ('marketplace_private.mutate_offer_revision(text,uuid,jsonb,uuid,text,uuid,text)','3f734b85522a18f8c983df42a58b7e9f')
 ) v(signature,hash) loop
 if md5(pg_get_functiondef(to_regprocedure(x.signature))) is distinct from x.hash then raise exception 'Product Destination baseline mismatch: %',x.signature;end if;
 end loop;
end;$fence$;

create function marketplace_private.valid_product_destination(v jsonb,canonical boolean) returns boolean language plpgsql immutable set search_path='' as $$
declare k text; address_count integer:=0; max_len integer;
begin
 if v is null or jsonb_typeof(v) is distinct from 'object' or not (v ?& array['placeId','streetNumber','streetName','unit','city','provinceCode','postalCode']) or (v-array['placeId','streetNumber','streetName','unit','city','provinceCode','postalCode'])<>'{}'::jsonb then return false;end if;
 foreach k in array array['placeId','streetNumber','streetName','unit','city','provinceCode','postalCode'] loop
  max_len:=case k when 'placeId' then 256 when 'streetNumber' then 40 when 'unit' then 80 when 'provinceCode' then 2 when 'postalCode' then 7 else 120 end;
  if jsonb_typeof(v->k) is distinct from 'string' or char_length(v->>k)>max_len or v->>k<>btrim(v->>k) or (v->>k) ~ '[[:cntrl:]]' then return false;end if;
 end loop;
 if v->>'placeId'<>'' and (char_length(v->>'placeId') not between 6 and 256 or v->>'placeId' !~ '^[A-Za-z0-9_-]+$') then return false;end if;
 foreach k in array array['streetNumber','streetName','city','provinceCode','postalCode'] loop if v->>k<>'' then address_count:=address_count+1;end if;end loop;
 if address_count not in (0,5) or (address_count=0 and v->>'placeId'='') or (canonical and (address_count<>5 or v->>'placeId'='')) then return false;end if;
 if address_count=5 and (v->>'provinceCode' not in ('AB','BC','MB','NB','NL','NS','NT','NU','ON','PE','QC','SK','YT') or v->>'postalCode' !~ '^[ABCEGHJKLMNPRSTVXY][0-9][ABCEGHJKLMNPRSTVWXYZ] [0-9][ABCEGHJKLMNPRSTVWXYZ][0-9]$') then return false;end if;
 return true;
end;$$;
revoke all on function marketplace_private.valid_product_destination(jsonb,boolean) from public,anon,authenticated,service_role;

create table marketplace_private.product_destinations (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references auth.users(id) on delete cascade,
 destination jsonb not null check(marketplace_private.valid_product_destination(destination,true)),
 area jsonb not null,
 digest text not null check(digest ~ '^[0-9a-f]{64}$'),
 verified_at timestamptz not null default clock_timestamp(),
 unique(owner_id,digest)
);
alter table marketplace_private.product_destinations enable row level security;
revoke all on table marketplace_private.product_destinations from public,anon,authenticated,service_role;
alter table public.listings add column preferred_destination_ref uuid references marketplace_private.product_destinations(id) deferrable initially deferred;
alter table public.listings add column preferred_delivery_area jsonb;
alter table public.listings add constraint listings_destination_pair_check check ((preferred_destination_ref is null and preferred_delivery_area is null) or (preferred_destination_ref is not null and preferred_delivery_area is not null and preferred_fulfillment='DELIVERY'));
-- Only an opaque random ref and verified coarse area can ever appear in public Listing rows.
grant insert(preferred_destination_ref,preferred_delivery_area),update(preferred_destination_ref,preferred_delivery_area) on public.listings to authenticated;
grant select(preferred_destination_ref,preferred_delivery_area) on public.listings to anon,authenticated;
create index listings_destination_ref_idx on public.listings(preferred_destination_ref) where preferred_destination_ref is not null;

create function public.marketplace_stage_product_destination(p_actor uuid,p_destination jsonb) returns uuid language plpgsql security definer set search_path='' as $$
declare ref uuid; a jsonb; d text;
begin
 if p_actor is null or not exists(select 1 from auth.users where id=p_actor and email_confirmed_at is not null) then raise exception 'Verified owner required.' using errcode='42501';end if;
 if not marketplace_private.valid_product_destination(p_destination,true) then raise exception 'Complete verified Destination required.' using errcode='23514';end if;
 a:=marketplace_private.normalize_delivery_area(jsonb_build_object('country_code','CA','province_code',p_destination->>'provinceCode','city_label',p_destination->>'city','postal_prefix',left(p_destination->>'postalCode',3)));
 d:=encode(sha256(convert_to(p_destination::text,'UTF8')),'hex');
 insert into marketplace_private.product_destinations as p(owner_id,destination,area,digest) values(p_actor,p_destination,a,d)
 on conflict(owner_id,digest) do update set verified_at=clock_timestamp() where p.destination=excluded.destination and p.area=excluded.area returning id into ref;
 if ref is null then raise exception 'Destination verification conflict.' using errcode='23505';end if;
 return ref;
end;$$;
revoke all on function public.marketplace_stage_product_destination(uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_stage_product_destination(uuid,jsonb) to service_role;

create function public.marketplace_own_product_destination(p_listing_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if auth.uid() is null or not coalesce(marketplace_private.is_verified_user(),false) then raise exception 'Verified owner required.' using errcode='42501';end if;
 if not exists(select 1 from public.listings l where l.id=p_listing_id and l.seller_id=auth.uid()) then raise exception 'Destination not accessible.' using errcode='42501';end if;
 select d.destination into result from public.listings l join marketplace_private.product_destinations d on d.id=l.preferred_destination_ref and d.owner_id=l.seller_id where l.id=p_listing_id and l.seller_id=auth.uid();
 return result;
end;$$;
revoke all on function public.marketplace_own_product_destination(uuid) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_own_product_destination(uuid) to authenticated;

create function marketplace_private.guard_product_destination() returns trigger language plpgsql security definer set search_path='' as $$
declare d marketplace_private.product_destinations; imported jsonb; k text;
begin
 if tg_op='UPDATE' and row(new.preferred_destination_ref,new.preferred_delivery_area,new.preferred_fulfillment,new.seller_id) is not distinct from row(old.preferred_destination_ref,old.preferred_delivery_area,old.preferred_fulfillment,old.seller_id) then return new;end if;
 -- Switching to Meeting through an older client must not retain a Delivery preference.
 if new.preferred_fulfillment<>'DELIVERY' then
  if tg_op='UPDATE' and row(new.preferred_destination_ref,new.preferred_delivery_area) is not distinct from row(old.preferred_destination_ref,old.preferred_delivery_area) then new.preferred_destination_ref:=null;new.preferred_delivery_area:=null;
  elsif new.preferred_destination_ref is not null or new.preferred_delivery_area is not null then raise exception 'Meeting cannot have a Delivery Destination.' using errcode='23514';end if;
 end if;
 if tg_op='UPDATE' and row(new.preferred_destination_ref,new.preferred_delivery_area) is distinct from row(old.preferred_destination_ref,old.preferred_delivery_area) then
  if old.status<>'available' or new.status<>'available' or (old.published_at is not null and (exists(select 1 from public.order_requests r where r.listing_id=old.id and r.status='active') or exists(select 1 from public.orders o where o.listing_id=old.id and o.holds_listing))) then raise exception 'Destination editing is locked during an active transaction.' using errcode='23514';end if;
  if old.listing_channel='resale' and old.published_at is not null and exists(select 1 from public.listing_favorites f where f.listing_id=old.id) then raise exception 'Resale editing is limited to price reductions after a favorite.' using errcode='23514';end if;
 end if;
 if new.preferred_destination_ref is not null then
  select * into d from marketplace_private.product_destinations where id=new.preferred_destination_ref and owner_id=new.seller_id;
  if not found or new.preferred_delivery_area is distinct from d.area or new.preferred_fulfillment<>'DELIVERY' or new.preferred_payment_mode is distinct from 'uu_pay' or new.preferred_delivery_method is null or new.preferred_delivery_method not in ('courier','seller_delivery') then raise exception 'Verified owner Destination required.' using errcode='23514';end if;
 elsif new.preferred_delivery_area is not null then raise exception 'Verified owner Destination required.' using errcode='23514';end if;
 if tg_op='INSERT' then
  -- A claimed CSV row with a Destination cannot publish a different or unverified address.
  select r.input->'destination' into imported from marketplace_private.listing_import_rows r join marketplace_private.listing_import_batches b on b.id=r.batch_id where b.owner_id=new.seller_id and b.listing_channel=new.listing_channel and r.status='creating' and r.creation_action_id=case when new.listing_channel='shop' then new.id else new.import_action_id end;
  if imported is not null then
   if new.preferred_destination_ref is null or not marketplace_private.valid_product_destination(imported,false) then raise exception 'CSV Destination requires verification.' using errcode='23514';end if;
   if imported->>'placeId'<>'' and imported->>'placeId' is distinct from d.destination->>'placeId' then raise exception 'CSV Destination mismatch.' using errcode='23514';end if;
   if imported->>'unit' is distinct from d.destination->>'unit' then raise exception 'CSV Destination unit mismatch.' using errcode='23514';end if;
   foreach k in array array['streetNumber','streetName','city','provinceCode','postalCode'] loop
    if imported->>k<>'' and lower(regexp_replace(imported->>k,'[[:space:]]+',' ','g')) is distinct from lower(regexp_replace(d.destination->>k,'[[:space:]]+',' ','g')) then raise exception 'CSV Destination mismatch.' using errcode='23514';end if;
   end loop;
  end if;
 end if;
 return new;
end;$$;
revoke all on function marketplace_private.guard_product_destination() from public,anon,authenticated,service_role;
create trigger zz_listings_product_destination_guard before insert or update on public.listings for each row execute function marketplace_private.guard_product_destination();

-- Exact-anchor alterations retain existing function ownership, ACL, inventory, RLS, and command idempotency.
create function pg_temp.uu_destination_replace(d text,a text,b text) returns text language plpgsql as $$begin
 if (length(d)-length(replace(d,a,'')))/length(a)<>1 then raise exception 'Product Destination SQL anchor mismatch';end if;return replace(d,a,b);end;$$;
do $patch$
declare d text;
begin
 d:=pg_get_functiondef(to_regprocedure('public.marketplace_create_shop_listing(jsonb,uuid)'));
 d:=pg_temp.uu_destination_replace(d,$a$'estimated_delivery_fee_cents','preferred_delivery_method'];$a$,$b$'estimated_delivery_fee_cents','preferred_delivery_method','preferred_destination_ref','preferred_delivery_area'];$b$);
 d:=pg_temp.uu_destination_replace(d,$a$estimated_delivery_fee_cents,preferred_delivery_method)$a$,$b$estimated_delivery_fee_cents,preferred_delivery_method,preferred_destination_ref,preferred_delivery_area)$b$);
 d:=pg_temp.uu_destination_replace(d,$a$v.estimated_delivery_fee_cents,v.preferred_delivery_method) on conflict$a$,$b$v.estimated_delivery_fee_cents,v.preferred_delivery_method,v.preferred_destination_ref,v.preferred_delivery_area) on conflict$b$);
 execute d;
 d:=pg_get_functiondef(to_regprocedure('public.marketplace_create_listing_import_batch(text,uuid,jsonb)'));
 d:=pg_temp.uu_destination_replace(d,$a$'estimatedDeliveryFeeCents','deliveryMethod','imageUrls'))$a$,$b$'estimatedDeliveryFeeCents','deliveryMethod','destination','imageUrls'))$b$);
 d:=pg_temp.uu_destination_replace(d,$a$or jsonb_typeof(row_input->'imageUrls') <> 'array' then$a$,$b$or jsonb_typeof(row_input->'imageUrls') <> 'array'
      or (row_input ? 'destination' and not marketplace_private.valid_product_destination(row_input->'destination',false)) then$b$);
 execute d;
 d:=pg_get_functiondef(to_regprocedure('marketplace_private.public_shop_product(public.listings)'));
 d:=pg_temp.uu_destination_replace(d,$a$'preferredDeliveryMethod',p_listing.preferred_delivery_method,$a$,$b$'preferredDeliveryArea',p_listing.preferred_delivery_area,'preferredDeliveryMethod',p_listing.preferred_delivery_method,$b$);
 execute d;
 d:=pg_get_functiondef(to_regprocedure('marketplace_private.mutate_offer_revision(text,uuid,jsonb,uuid,text,uuid,text)'));
 d:=pg_temp.uu_destination_replace(d,$a$'delivery_method',l.preferred_delivery_method,'delivery_fee_cents',l.estimated_delivery_fee_cents)$a$,$b$'delivery_method',l.preferred_delivery_method,'delivery_fee_cents',l.estimated_delivery_fee_cents,'delivery_area',l.preferred_delivery_area)$b$);
 execute d;
end;$patch$;
notify pgrst,'reload schema';
