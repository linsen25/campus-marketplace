-- ============================================================================
-- BEGIN: supabase/migrations/20261114224032_resale_meeting_area_location_detail.sql
-- ============================================================================
-- Resale Create flow: retain the legacy fulfillment values while storing the
-- independently chosen Meeting area and optional free-text location detail.
-- This migration does not configure campus places or contact an external API.
begin;

do $$
begin
  if to_regclass('public.listings') is null
     or not exists (
       select 1 from pg_attribute
       where attrelid = 'public.listings'::regclass
         and attname in ('preferred_fulfillment','meeting_location','meeting_location_provider','meeting_place_id')
         and not attisdropped
       group by attrelid having count(*) = 4
     ) then
    raise exception 'Listing meeting baseline is missing.' using errcode = '55000';
  end if;
end;
$$;

alter table public.listings
  add column meeting_area text,
  add column meeting_location_detail text;

alter table public.listings
  add constraint listings_meeting_area_check
    check (meeting_area is null or meeting_area in ('ON_CAMPUS','OTHER')),
  add constraint listings_meeting_location_detail_check
    check (
      meeting_location_detail is null
      or (
        char_length(meeting_location_detail) between 1 and 500
        and meeting_location_detail = btrim(meeting_location_detail)
      )
    );

grant insert(meeting_area, meeting_location_detail),
      update(meeting_area, meeting_location_detail)
  on public.listings to authenticated;

create or replace function marketplace_private.protect_listing_meeting()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if row(
    old.meeting_location,
    old.meeting_location_provider,
    old.meeting_place_id,
    old.meeting_area,
    old.meeting_location_detail
  ) is distinct from row(
    new.meeting_location,
    new.meeting_location_provider,
    new.meeting_place_id,
    new.meeting_area,
    new.meeting_location_detail
  ) and old.status <> 'available' then
    raise exception 'Only available Listing Meeting defaults may change.' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function marketplace_private.protect_listing_meeting() from public, anon, authenticated, service_role;

drop trigger listings_meeting_guard on public.listings;
create trigger listings_meeting_guard
  before update of meeting_location, meeting_location_provider, meeting_place_id, meeting_area, meeting_location_detail
  on public.listings
  for each row execute function marketplace_private.protect_listing_meeting();

create function marketplace_private.enforce_resale_listing_meeting_contract()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Shop publication has its own authority and is deliberately untouched.
  if new.listing_channel <> 'resale' then return new; end if;

  if new.preferred_fulfillment = 'DELIVERY' then
    if new.meeting_area is not null
       or new.meeting_location is not null
       or new.meeting_location_provider is not null
       or new.meeting_place_id is not null
       or new.meeting_location_detail is not null then
      raise exception 'Delivery listings cannot include Meeting location data.' using errcode = '23514';
    end if;
    return new;
  end if;

  if new.preferred_fulfillment <> 'ON_CAMPUS'
     or new.meeting_area not in ('ON_CAMPUS','OTHER')
     or new.meeting_location is null
     or new.meeting_location_provider <> 'google'
     or not marketplace_private.valid_meeting_reference(new.meeting_location_provider, new.meeting_place_id) then
    raise exception 'A verified Google Place and Meeting area are required.' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function marketplace_private.enforce_resale_listing_meeting_contract() from public, anon, authenticated, service_role;

create trigger listings_resale_meeting_contract
  before insert or update of preferred_fulfillment, meeting_area, meeting_location, meeting_location_provider, meeting_place_id, meeting_location_detail
  on public.listings
  for each row execute function marketplace_private.enforce_resale_listing_meeting_contract();

commit;
-- ============================================================================
-- END: supabase/migrations/20261114224032_resale_meeting_area_location_detail.sql
-- ============================================================================

-- ============================================================================
-- BEGIN: supabase/migrations/20261116010000_shop_listing_location_public_projection.sql
-- ============================================================================
-- Keep Shop Listing creation and its public projection aligned with the
-- already-persisted Meeting-area and location-detail Listing contract.
-- This migration is forward-only; it neither changes RLS nor grants access.
begin;

create or replace function public.marketplace_create_shop_listing(p_input jsonb,p_client_action_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); v public.listings; prior public.listings; k text;
 allowed text[]:=array['title','description','price_cents','currency','category','subcategory','condition','pickup_area','expected_image_count','preferred_payment_mode','preferred_fulfillment','meeting_area','meeting_location','meeting_location_provider','meeting_place_id','meeting_location_detail','estimated_delivery_fee_cents'];
begin
 if actor is null or not coalesce(marketplace_private.is_verified_user(),false) or not coalesce(marketplace_private.is_shop_operator(actor),false) then raise exception 'Approved Shop account required.' using errcode='42501'; end if;
 if p_client_action_id is null or jsonb_typeof(p_input) is distinct from 'object' or (p_input-allowed)<>'{}'::jsonb or not(p_input ?& array['title','description','price_cents','currency','category','subcategory','expected_image_count','preferred_payment_mode','preferred_fulfillment','estimated_delivery_fee_cents']) then raise exception 'Valid product fields and action ID required.' using errcode='23514'; end if;
 foreach k in array array['title','description','currency','category','subcategory','preferred_payment_mode','preferred_fulfillment'] loop if jsonb_typeof(p_input->k) is distinct from 'string' then raise exception 'Product fields must be text.' using errcode='23514'; end if; end loop;
 foreach k in array array['condition','pickup_area','meeting_area','meeting_location','meeting_location_provider','meeting_place_id','meeting_location_detail'] loop if p_input ? k and jsonb_typeof(p_input->k) not in('string','null') then raise exception 'Invalid optional product field.' using errcode='23514'; end if; end loop;
 foreach k in array array['price_cents','expected_image_count','estimated_delivery_fee_cents'] loop if jsonb_typeof(p_input->k) is distinct from 'number' or (p_input->>k)::numeric<>trunc((p_input->>k)::numeric) or (p_input->>k)::numeric not between 0 and 9007199254740991 then raise exception 'Product amounts/count must be valid integers.' using errcode='23514'; end if; end loop;
 if (p_input->>'expected_image_count')::numeric not between 1 and 6 then raise exception 'Expected image count must be between 1 and 6.' using errcode='23514'; end if;
 select * into v from jsonb_populate_record(null::public.listings,p_input);
 if marketplace_private.shop_profile_text_length(v.title) not between 1 and 120 or marketplace_private.shop_profile_text_length(v.description)>5000 or v.currency<>'CAD' or v.expected_image_count not between 1 and 6 or (v.pickup_area is not null and marketplace_private.shop_profile_text_length(v.pickup_area) not between 1 and 120) or v.preferred_fulfillment not in('ON_CAMPUS','DELIVERY') or v.preferred_payment_mode not in('uu_pay','external') or (v.preferred_fulfillment='DELIVERY' and v.preferred_payment_mode<>'uu_pay') then raise exception 'Check the product fields.' using errcode='23514'; end if;
 if v.meeting_location_detail is not null and (char_length(v.meeting_location_detail) not between 1 and 100 or v.meeting_location_detail<>btrim(v.meeting_location_detail)) then raise exception 'Check the Location detail.' using errcode='23514'; end if;
 if v.preferred_fulfillment='DELIVERY' then
  if v.meeting_area is not null or v.meeting_location is not null or v.meeting_location_provider is not null or v.meeting_place_id is not null or v.meeting_location_detail is not null then raise exception 'Delivery listings cannot include Meeting location data.' using errcode='23514'; end if;
 elsif v.meeting_area not in('ON_CAMPUS','OTHER') or v.meeting_location is null or v.meeting_location_provider<>'google' or not marketplace_private.valid_meeting_reference(v.meeting_location_provider,v.meeting_place_id) then
  raise exception 'A valid Google Meeting place and area are required.' using errcode='23514';
 end if;
 perform 1 from public.shops where owner_id=actor for key share; if not found then raise exception 'Owned Shop required.' using errcode='42501'; end if;
 insert into public.listings(id,seller_id,listing_channel,title,description,price_cents,currency,category,subcategory,condition,pickup_area,expected_image_count,preferred_payment_mode,preferred_fulfillment,meeting_area,meeting_location,meeting_location_provider,meeting_place_id,meeting_location_detail,estimated_delivery_fee_cents)
 values(p_client_action_id,actor,'shop',v.title,v.description,v.price_cents,v.currency,v.category,v.subcategory,v.condition,v.pickup_area,v.expected_image_count,v.preferred_payment_mode,v.preferred_fulfillment,v.meeting_area,v.meeting_location,v.meeting_location_provider,v.meeting_place_id,v.meeting_location_detail,v.estimated_delivery_fee_cents) on conflict(id) do nothing;
 select * into prior from public.listings where id=p_client_action_id for update; if prior.seller_id is distinct from actor or prior.listing_channel<>'shop' or not(to_jsonb(prior) @> p_input) then raise exception 'Conflicting product creation retry.' using errcode='23505'; end if; return prior.id;
end;$$;
revoke all on function public.marketplace_create_shop_listing(jsonb,uuid) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_create_shop_listing(jsonb,uuid) to authenticated;

create or replace function marketplace_private.public_shop_product(p_listing public.listings) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_strip_nulls(jsonb_build_object('id',p_listing.id,'listingChannel','shop','title',p_listing.title,
  'description',p_listing.description,'price',p_listing.price_cents,'currency',p_listing.currency,
  'category',p_listing.category,'subcategory',p_listing.subcategory,'condition',p_listing.condition,
  'preferredPaymentMode',p_listing.preferred_payment_mode,'preferredFulfillment',p_listing.preferred_fulfillment,
  'meetingArea',p_listing.meeting_area,
  'meetingLocation',case when p_listing.meeting_location is not null then jsonb_build_object('label',p_listing.meeting_location) else null end,
  'meetingLocationDetail',p_listing.meeting_location_detail,
  'estimatedDeliveryFeeCents',p_listing.estimated_delivery_fee_cents,'status',p_listing.status,
  'createdAt',p_listing.created_at,'updatedAt',p_listing.updated_at,'publishedAt',p_listing.published_at,
  'seller',jsonb_build_object('id',p_listing.seller_id,'displayName',p.username,
    'uwoEmailVerified',marketplace_private.is_uwo_email_verified(p_listing.seller_id)),
  'shop',jsonb_build_object('id',s.id,'shopName',s.name,'username',p.username),
  'photoUrls',(select coalesce(jsonb_agg('/api/listing-media/'||i.id::text order by i.slot),'[]'::jsonb)
   from public.listing_images i where i.listing_id=p_listing.id and i.owner_id=p_listing.seller_id and i.ready)))
 from public.profiles p join public.shops s on s.owner_id=p.id where p.id=p_listing.seller_id;
$$;
revoke all on function marketplace_private.public_shop_product(public.listings) from public,anon,authenticated,service_role;

commit;
-- ============================================================================
-- END: supabase/migrations/20261116010000_shop_listing_location_public_projection.sql
-- ============================================================================

-- ============================================================================
-- BEGIN: supabase/migrations/20261116020000_optional_listing_subcategory.sql
-- ============================================================================
-- Task B: a Listing must always have a canonical category, while its
-- subcategory is optional. This is forward-only and is intentionally not
-- applied by the client or test suite.
begin;

alter table public.listings alter column subcategory drop not null;
alter table public.listings drop constraint if exists listings_category_subcategory_check;
alter table public.listings add constraint listings_category_subcategory_check check (
  subcategory is null or
  (category = 'Electronics' and subcategory in ('Computers & Tablets', 'Phones & Accessories', 'Monitors', 'Audio & Headphones', 'Gaming & Consoles', 'Cameras', 'Cables & Accessories')) or
  (category = 'Home & Dorm' and subcategory in ('Furniture', 'Kitchen & Dining', 'Small Appliances', 'Bedding & Bath', 'Storage & Organization', 'Lighting & Decor', 'Cleaning')) or
  (category = 'Textbooks & School' and subcategory in ('Textbooks', 'Calculators', 'Stationery', 'School Supplies', 'Lab & Art Supplies', 'Backpacks')) or
  (category = 'Clothing & Accessories' and subcategory in ('Tops & Bottoms', 'Outerwear', 'Shoes', 'Bags', 'Accessories', 'Formalwear')) or
  (category = 'Sports & Outdoors' and subcategory in ('Fitness & Gym', 'Team Sports', 'Racket Sports', 'Winter Sports', 'Camping & Outdoors', 'Other Sports')) or
  (category = 'Bikes & Mobility' and subcategory in ('Bikes', 'E-bikes & Scooters', 'Skateboards', 'Helmets & Safety', 'Locks & Lights', 'Parts & Accessories')) or
  (category = 'Games & Hobbies' and subcategory in ('Video Games', 'Board Games', 'Musical Instruments', 'Books & Media', 'Arts & Crafts', 'Collectibles')) or
  (category = 'Other' and subcategory in ('Other'))
);

alter table public.listings drop column search_text;
alter table public.listings add column search_text text generated always as (
  title || ' ' || description || ' ' || coalesce(pickup_area, '') || ' ' || category || ' ' || coalesce(subcategory, '')
) stored;

create or replace function public.marketplace_create_shop_listing(p_input jsonb,p_client_action_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); v public.listings; prior public.listings; k text;
 allowed text[]:=array['title','description','price_cents','currency','category','subcategory','condition','pickup_area','expected_image_count','preferred_payment_mode','preferred_fulfillment','meeting_area','meeting_location','meeting_location_provider','meeting_place_id','meeting_location_detail','estimated_delivery_fee_cents'];
begin
 if actor is null or not coalesce(marketplace_private.is_verified_user(),false) or not coalesce(marketplace_private.is_shop_operator(actor),false) then raise exception 'Approved Shop account required.' using errcode='42501'; end if;
 if p_client_action_id is null or jsonb_typeof(p_input) is distinct from 'object' or (p_input-allowed)<>'{}'::jsonb or not(p_input ?& array['title','description','price_cents','currency','category','expected_image_count','preferred_payment_mode','preferred_fulfillment','estimated_delivery_fee_cents']) then raise exception 'Valid product fields and action ID required.' using errcode='23514'; end if;
 foreach k in array array['title','description','currency','category','preferred_payment_mode','preferred_fulfillment'] loop if jsonb_typeof(p_input->k) is distinct from 'string' then raise exception 'Product fields must be text.' using errcode='23514'; end if; end loop;
 foreach k in array array['subcategory','condition','pickup_area','meeting_area','meeting_location','meeting_location_provider','meeting_place_id','meeting_location_detail'] loop if p_input ? k and jsonb_typeof(p_input->k) not in('string','null') then raise exception 'Invalid optional product field.' using errcode='23514'; end if; end loop;
 foreach k in array array['price_cents','expected_image_count','estimated_delivery_fee_cents'] loop if jsonb_typeof(p_input->k) is distinct from 'number' or (p_input->>k)::numeric<>trunc((p_input->>k)::numeric) or (p_input->>k)::numeric not between 0 and 9007199254740991 then raise exception 'Product amounts/count must be valid integers.' using errcode='23514'; end if; end loop;
 if (p_input->>'expected_image_count')::numeric not between 1 and 6 then raise exception 'Expected image count must be between 1 and 6.' using errcode='23514'; end if;
 select * into v from jsonb_populate_record(null::public.listings,p_input);
 if marketplace_private.shop_profile_text_length(v.title) not between 1 and 120 or marketplace_private.shop_profile_text_length(v.description)>5000 or v.currency<>'CAD' or v.expected_image_count not between 1 and 6 or (v.pickup_area is not null and marketplace_private.shop_profile_text_length(v.pickup_area) not between 1 and 120) or v.preferred_fulfillment not in('ON_CAMPUS','DELIVERY') or v.preferred_payment_mode not in('uu_pay','external','in_person','interac_etransfer') or (v.preferred_fulfillment='DELIVERY' and v.preferred_payment_mode<>'uu_pay') then raise exception 'Check the product fields.' using errcode='23514'; end if;
 if v.meeting_location_detail is not null and (char_length(v.meeting_location_detail) not between 1 and 100 or v.meeting_location_detail<>btrim(v.meeting_location_detail)) then raise exception 'Check the Location detail.' using errcode='23514'; end if;
 if v.preferred_fulfillment='DELIVERY' then
  if v.meeting_area is not null or v.meeting_location is not null or v.meeting_location_provider is not null or v.meeting_place_id is not null or v.meeting_location_detail is not null then raise exception 'Delivery listings cannot include Meeting location data.' using errcode='23514'; end if;
 elsif v.meeting_area not in('ON_CAMPUS','OTHER') or v.meeting_location is null or v.meeting_location_provider<>'google' or not marketplace_private.valid_meeting_reference(v.meeting_location_provider,v.meeting_place_id) then
  raise exception 'A valid Google Meeting place and area are required.' using errcode='23514';
 end if;
 perform 1 from public.shops where owner_id=actor for key share; if not found then raise exception 'Owned Shop required.' using errcode='42501'; end if;
 insert into public.listings(id,seller_id,listing_channel,title,description,price_cents,currency,category,subcategory,condition,pickup_area,expected_image_count,preferred_payment_mode,preferred_fulfillment,meeting_area,meeting_location,meeting_location_provider,meeting_place_id,meeting_location_detail,estimated_delivery_fee_cents)
 values(p_client_action_id,actor,'shop',v.title,v.description,v.price_cents,v.currency,v.category,v.subcategory,v.condition,v.pickup_area,v.expected_image_count,v.preferred_payment_mode,v.preferred_fulfillment,v.meeting_area,v.meeting_location,v.meeting_location_provider,v.meeting_place_id,v.meeting_location_detail,v.estimated_delivery_fee_cents) on conflict(id) do nothing;
 select * into prior from public.listings where id=p_client_action_id for update; if prior.seller_id is distinct from actor or prior.listing_channel<>'shop' or not(to_jsonb(prior) @> p_input) then raise exception 'Conflicting product creation retry.' using errcode='23505'; end if; return prior.id;
end;$$;
revoke all on function public.marketplace_create_shop_listing(jsonb,uuid) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_create_shop_listing(jsonb,uuid) to authenticated;

commit;
-- ============================================================================
-- END: supabase/migrations/20261116020000_optional_listing_subcategory.sql
-- ============================================================================

-- ============================================================================
-- BEGIN: supabase/migrations/20261116030000_delivery_interac_listing_preference.sql
-- ============================================================================
-- Task B: Listing preferences may offer Interac e-Transfer for Delivery.
-- Offer/Order settlement remains separately constrained by its own protocol.
begin;

alter table public.listings drop constraint if exists listings_delivery_payment_mode;
alter table public.listings add constraint listings_delivery_payment_mode check (
  preferred_fulfillment='ON_CAMPUS' or preferred_payment_mode in ('uu_pay','interac_etransfer')
);

create or replace function public.marketplace_create_shop_listing(p_input jsonb,p_client_action_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); v public.listings; prior public.listings; k text;
 allowed text[]:=array['title','description','price_cents','currency','category','subcategory','condition','pickup_area','expected_image_count','preferred_payment_mode','preferred_fulfillment','meeting_area','meeting_location','meeting_location_provider','meeting_place_id','meeting_location_detail','estimated_delivery_fee_cents'];
begin
 if actor is null or not coalesce(marketplace_private.is_verified_user(),false) or not coalesce(marketplace_private.is_shop_operator(actor),false) then raise exception 'Approved Shop account required.' using errcode='42501'; end if;
 if p_client_action_id is null or jsonb_typeof(p_input) is distinct from 'object' or (p_input-allowed)<>'{}'::jsonb or not(p_input ?& array['title','description','price_cents','currency','category','expected_image_count','preferred_payment_mode','preferred_fulfillment','estimated_delivery_fee_cents']) then raise exception 'Valid product fields and action ID required.' using errcode='23514'; end if;
 foreach k in array array['title','description','currency','category','preferred_payment_mode','preferred_fulfillment'] loop if jsonb_typeof(p_input->k) is distinct from 'string' then raise exception 'Product fields must be text.' using errcode='23514'; end if; end loop;
 foreach k in array array['subcategory','condition','pickup_area','meeting_area','meeting_location','meeting_location_provider','meeting_place_id','meeting_location_detail'] loop if p_input ? k and jsonb_typeof(p_input->k) not in('string','null') then raise exception 'Invalid optional product field.' using errcode='23514'; end if; end loop;
 foreach k in array array['price_cents','expected_image_count','estimated_delivery_fee_cents'] loop if jsonb_typeof(p_input->k) is distinct from 'number' or (p_input->>k)::numeric<>trunc((p_input->>k)::numeric) or (p_input->>k)::numeric not between 0 and 9007199254740991 then raise exception 'Product amounts/count must be valid integers.' using errcode='23514'; end if; end loop;
 if (p_input->>'expected_image_count')::numeric not between 1 and 6 then raise exception 'Expected image count must be between 1 and 6.' using errcode='23514'; end if;
 select * into v from jsonb_populate_record(null::public.listings,p_input);
 if marketplace_private.shop_profile_text_length(v.title) not between 1 and 120 or marketplace_private.shop_profile_text_length(v.description)>5000 or v.currency<>'CAD' or v.expected_image_count not between 1 and 6 or (v.pickup_area is not null and marketplace_private.shop_profile_text_length(v.pickup_area) not between 1 and 120) or v.preferred_fulfillment not in('ON_CAMPUS','DELIVERY') or v.preferred_payment_mode not in('uu_pay','external','in_person','interac_etransfer') or (v.preferred_fulfillment='DELIVERY' and v.preferred_payment_mode not in('uu_pay','interac_etransfer')) then raise exception 'Check the product fields.' using errcode='23514'; end if;
 if v.meeting_location_detail is not null and (char_length(v.meeting_location_detail) not between 1 and 100 or v.meeting_location_detail<>btrim(v.meeting_location_detail)) then raise exception 'Check the Location detail.' using errcode='23514'; end if;
 if v.preferred_fulfillment='DELIVERY' then
  if v.meeting_area is not null or v.meeting_location is not null or v.meeting_location_provider is not null or v.meeting_place_id is not null or v.meeting_location_detail is not null then raise exception 'Delivery listings cannot include Meeting location data.' using errcode='23514'; end if;
 elsif v.meeting_area not in('ON_CAMPUS','OTHER') or v.meeting_location is null or v.meeting_location_provider<>'google' or not marketplace_private.valid_meeting_reference(v.meeting_location_provider,v.meeting_place_id) then
  raise exception 'A valid Google Meeting place and area are required.' using errcode='23514';
 end if;
 perform 1 from public.shops where owner_id=actor for key share; if not found then raise exception 'Owned Shop required.' using errcode='42501'; end if;
 insert into public.listings(id,seller_id,listing_channel,title,description,price_cents,currency,category,subcategory,condition,pickup_area,expected_image_count,preferred_payment_mode,preferred_fulfillment,meeting_area,meeting_location,meeting_location_provider,meeting_place_id,meeting_location_detail,estimated_delivery_fee_cents)
 values(p_client_action_id,actor,'shop',v.title,v.description,v.price_cents,v.currency,v.category,v.subcategory,v.condition,v.pickup_area,v.expected_image_count,v.preferred_payment_mode,v.preferred_fulfillment,v.meeting_area,v.meeting_location,v.meeting_location_provider,v.meeting_place_id,v.meeting_location_detail,v.estimated_delivery_fee_cents) on conflict(id) do nothing;
 select * into prior from public.listings where id=p_client_action_id for update; if prior.seller_id is distinct from actor or prior.listing_channel<>'shop' or not(to_jsonb(prior) @> p_input) then raise exception 'Conflicting product creation retry.' using errcode='23505'; end if; return prior.id;
end;$$;
revoke all on function public.marketplace_create_shop_listing(jsonb,uuid) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_create_shop_listing(jsonb,uuid) to authenticated;

commit;
-- ============================================================================
-- END: supabase/migrations/20261116030000_delivery_interac_listing_preference.sql
-- ============================================================================

-- ============================================================================
-- BEGIN: supabase/migrations/20261116102654_shop_inventory_security_foundation.sql
-- ============================================================================
-- C2: private, Shop-only inventory foundation.  This migration intentionally
-- does not change Listing creation, public projections, Orders, or UI.  C3
-- must call marketplace_private.initialize_shop_inventory from the final
-- marketplace_create_shop_listing implementation.
begin;

create table marketplace_private.shop_inventory (
  listing_id uuid primary key references public.listings(id) on delete restrict,
  shop_id uuid not null references public.shops(id) on delete restrict,
  owner_id uuid not null references public.profiles(id) on delete restrict,
  on_hand_quantity integer not null check (on_hand_quantity >= 0),
  reserved_quantity integer not null default 0 check (reserved_quantity >= 0),
  available_quantity integer generated always as (on_hand_quantity - reserved_quantity) stored,
  low_stock_threshold integer not null default 0 check (low_stock_threshold >= 0),
  revision bigint not null default 1 check (revision between 1 and 9007199254740991),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  check (reserved_quantity <= on_hand_quantity)
);

create unique index shop_inventory_shop_listing_owner
  on marketplace_private.shop_inventory(shop_id, listing_id, owner_id);
create index shop_inventory_owner_lookup
  on marketplace_private.shop_inventory(owner_id, shop_id);

create table marketplace_private.shop_inventory_adjustments (
  id uuid primary key default gen_random_uuid(),
  inventory_listing_id uuid not null references marketplace_private.shop_inventory(listing_id) on delete restrict,
  listing_id uuid not null references public.listings(id) on delete restrict,
  shop_id uuid not null references public.shops(id) on delete restrict,
  actor_id uuid references public.profiles(id) on delete restrict,
  action_id uuid not null,
  reason text not null check (reason in ('initial_backfill','creation_initialization','manual_adjustment')),
  delta integer not null check (delta <> 0),
  before_on_hand_quantity integer not null check (before_on_hand_quantity >= 0),
  after_on_hand_quantity integer not null check (after_on_hand_quantity >= 0),
  created_at timestamptz not null default clock_timestamp(),
  check (after_on_hand_quantity = before_on_hand_quantity + delta),
  unique (inventory_listing_id, action_id)
);
create index shop_inventory_adjustments_listing_created
  on marketplace_private.shop_inventory_adjustments(inventory_listing_id, created_at desc);

alter table marketplace_private.shop_inventory enable row level security;
alter table marketplace_private.shop_inventory_adjustments enable row level security;
revoke all on marketplace_private.shop_inventory, marketplace_private.shop_inventory_adjustments
  from public, anon, authenticated, service_role;

create function marketplace_private.guard_shop_inventory_subject()
returns trigger language plpgsql security definer set search_path='' as $$
declare l public.listings; s public.shops;
begin
  if tg_op='UPDATE' and row(new.listing_id,new.shop_id,new.owner_id)
    is distinct from row(old.listing_id,old.shop_id,old.owner_id) then
    raise exception 'Inventory identity is immutable.' using errcode='23514';
  end if;
  select * into l from public.listings where id=new.listing_id for key share;
  if not found or l.listing_channel<>'shop' then
    raise exception 'Inventory is only available for Shop products.' using errcode='23514';
  end if;
  select * into s from public.shops where id=new.shop_id and owner_id=new.owner_id for key share;
  if not found or l.seller_id is distinct from new.owner_id or s.owner_id is distinct from l.seller_id then
    raise exception 'Inventory subject must be an owned Shop product.' using errcode='42501';
  end if;
  return new;
end;$$;

create trigger shop_inventory_subject_guard
before insert or update on marketplace_private.shop_inventory
for each row execute function marketplace_private.guard_shop_inventory_subject();

create function marketplace_private.guard_shop_inventory_adjustment_subject()
returns trigger language plpgsql security definer set search_path='' as $$
declare i marketplace_private.shop_inventory;
begin
  select * into i from marketplace_private.shop_inventory where listing_id=new.inventory_listing_id for key share;
  if not found or row(new.listing_id,new.shop_id)
    is distinct from row(i.listing_id,i.shop_id)
    or new.after_on_hand_quantity is distinct from i.on_hand_quantity
    or new.before_on_hand_quantity is distinct from i.on_hand_quantity-new.delta then
    raise exception 'Inventory adjustment does not match its inventory record.' using errcode='23514';
  end if;
  return new;
end;$$;

create trigger shop_inventory_adjustment_subject_guard
before insert on marketplace_private.shop_inventory_adjustments
for each row execute function marketplace_private.guard_shop_inventory_adjustment_subject();

create function marketplace_private.protect_shop_inventory_adjustment()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  raise exception 'Inventory adjustments are immutable.' using errcode='42501';
end;$$;
create trigger shop_inventory_adjustments_immutable
before update or delete on marketplace_private.shop_inventory_adjustments
for each row execute function marketplace_private.protect_shop_inventory_adjustment();

-- Internal C3 hook.  It has no executable grant; it derives ownership from
-- the Listing instead of accepting shop or owner IDs from a client.
create function marketplace_private.initialize_shop_inventory(p_listing_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare l public.listings; s public.shops; i marketplace_private.shop_inventory;
begin
  select * into l from public.listings where id=p_listing_id for update;
  if not found or l.listing_channel<>'shop' or l.status<>'available' or l.reserved_order_id is not null then
    raise exception 'Shop product required.' using errcode='23514';
  end if;
  select * into s from public.shops where owner_id=l.seller_id for key share;
  if not found then raise exception 'Owned Shop required.' using errcode='42501'; end if;
  insert into marketplace_private.shop_inventory(listing_id,shop_id,owner_id,on_hand_quantity,reserved_quantity,low_stock_threshold)
  values(l.id,s.id,l.seller_id,1,0,0)
  on conflict(listing_id) do nothing
  returning * into i;
  if i.listing_id is not null then
    insert into marketplace_private.shop_inventory_adjustments(
      inventory_listing_id,listing_id,shop_id,actor_id,action_id,reason,delta,before_on_hand_quantity,after_on_hand_quantity
    ) values(i.listing_id,i.listing_id,i.shop_id,null,gen_random_uuid(),'creation_initialization',1,0,1);
  else
    select * into i from marketplace_private.shop_inventory where listing_id=l.id;
  end if;
  return jsonb_build_object('listingId',i.listing_id,'shopId',i.shop_id,'onHandQuantity',i.on_hand_quantity,
    'reservedQuantity',i.reserved_quantity,'availableQuantity',i.available_quantity,'lowStockThreshold',i.low_stock_threshold,
    'revision',i.revision,'updatedAt',i.updated_at);
end;$$;

create function public.marketplace_shop_inventory(p_listing_id uuid, p_change jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); l public.listings; s public.shops; i marketplace_private.shop_inventory;
  prior marketplace_private.shop_inventory_adjustments; delta_value integer; expected_revision bigint;
  next_on_hand integer; v_action_id uuid;
begin
  if actor is null or not coalesce(marketplace_private.is_verified_user(),false)
    or not coalesce(marketplace_private.is_shop_operator(actor),false) then
    raise exception 'Approved Shop account required.' using errcode='42501';
  end if;
  select * into s from public.shops where owner_id=actor for key share;
  if not found then raise exception 'Owned Shop required.' using errcode='42501'; end if;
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
      'revision',i.revision,'updatedAt',i.updated_at);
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
  select adjustment.* into prior from marketplace_private.shop_inventory_adjustments adjustment
    where adjustment.inventory_listing_id=i.listing_id and adjustment.action_id=v_action_id;
  if found then
    return jsonb_build_object('listingId',i.listing_id,'shopId',i.shop_id,'onHandQuantity',i.on_hand_quantity,
      'reservedQuantity',i.reserved_quantity,'availableQuantity',i.available_quantity,
      'lowStockThreshold',i.low_stock_threshold,'revision',i.revision,'idempotent',true,'updatedAt',prior.created_at);
  end if;
  delta_value:=(p_change->>'delta')::integer;
  expected_revision:=(p_change->>'expectedRevision')::bigint;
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
    inventory_listing_id,listing_id,shop_id,actor_id,action_id,reason,delta,before_on_hand_quantity,after_on_hand_quantity
  ) values(i.listing_id,i.listing_id,i.shop_id,actor,v_action_id,'manual_adjustment',delta_value,
    i.on_hand_quantity-delta_value,i.on_hand_quantity);
  return jsonb_build_object('listingId',i.listing_id,'shopId',i.shop_id,'onHandQuantity',i.on_hand_quantity,
    'reservedQuantity',i.reserved_quantity,'availableQuantity',i.available_quantity,'lowStockThreshold',i.low_stock_threshold,
    'revision',i.revision,'idempotent',false,'updatedAt',i.updated_at);
end;$$;

revoke all on function marketplace_private.guard_shop_inventory_subject(),
  marketplace_private.guard_shop_inventory_adjustment_subject(),
  marketplace_private.protect_shop_inventory_adjustment(),
  marketplace_private.initialize_shop_inventory(uuid) from public, anon, authenticated, service_role;
revoke all on function public.marketplace_shop_inventory(uuid,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.marketplace_shop_inventory(uuid,jsonb) to authenticated;

-- Only legacy Shop listings with unambiguous single-unit states receive rows.
-- pending/reserved rows are deliberately skipped: current one-listing-one-order
-- semantics cannot safely be transformed into a multi-unit reservation here.
with inserted as (
  insert into marketplace_private.shop_inventory(
    listing_id,shop_id,owner_id,on_hand_quantity,reserved_quantity,low_stock_threshold
  )
  select l.id,s.id,l.seller_id,case when l.status='sold' then 0 else 1 end,0,0
  from public.listings l join public.shops s on s.owner_id=l.seller_id
  where l.listing_channel='shop' and l.status in ('available','sold')
  on conflict(listing_id) do nothing
  returning *
)
insert into marketplace_private.shop_inventory_adjustments(
  inventory_listing_id,listing_id,shop_id,actor_id,action_id,reason,delta,before_on_hand_quantity,after_on_hand_quantity
)
select listing_id,listing_id,shop_id,null,gen_random_uuid(),'initial_backfill',on_hand_quantity,0,on_hand_quantity
from inserted
where on_hand_quantity>0;

commit;
-- ============================================================================
-- END: supabase/migrations/20261116102654_shop_inventory_security_foundation.sql
-- ============================================================================

-- ============================================================================
-- BEGIN: supabase/migrations/20261116114008_shop_inventory_integration.sql
-- ============================================================================
-- C3: integrate the approved C2 inventory foundation without changing
-- Listing lifecycle, Orders, Offers, or the public quantity boundary.
begin;

-- This is the final Task B version of the Shop creation contract plus one
-- idempotent C2 initialization call.  The helper conflict-noops, so a replay
-- of the same client action can never reset a quantity already adjusted.
create or replace function public.marketplace_create_shop_listing(p_input jsonb,p_client_action_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); v public.listings; prior public.listings; k text;
 allowed text[]:=array['title','description','price_cents','currency','category','subcategory','condition','pickup_area','expected_image_count','preferred_payment_mode','preferred_fulfillment','meeting_area','meeting_location','meeting_location_provider','meeting_place_id','meeting_location_detail','estimated_delivery_fee_cents'];
begin
 if actor is null or not coalesce(marketplace_private.is_verified_user(),false) or not coalesce(marketplace_private.is_shop_operator(actor),false) then raise exception 'Approved Shop account required.' using errcode='42501'; end if;
 if p_client_action_id is null or jsonb_typeof(p_input) is distinct from 'object' or (p_input-allowed)<>'{}'::jsonb or not(p_input ?& array['title','description','price_cents','currency','category','expected_image_count','preferred_payment_mode','preferred_fulfillment','estimated_delivery_fee_cents']) then raise exception 'Valid product fields and action ID required.' using errcode='23514'; end if;
 foreach k in array array['title','description','currency','category','preferred_payment_mode','preferred_fulfillment'] loop if jsonb_typeof(p_input->k) is distinct from 'string' then raise exception 'Product fields must be text.' using errcode='23514'; end if; end loop;
 foreach k in array array['subcategory','condition','pickup_area','meeting_area','meeting_location','meeting_location_provider','meeting_place_id','meeting_location_detail'] loop if p_input ? k and jsonb_typeof(p_input->k) not in('string','null') then raise exception 'Invalid optional product field.' using errcode='23514'; end if; end loop;
 foreach k in array array['price_cents','expected_image_count','estimated_delivery_fee_cents'] loop if jsonb_typeof(p_input->k) is distinct from 'number' or (p_input->>k)::numeric<>trunc((p_input->>k)::numeric) or (p_input->>k)::numeric not between 0 and 9007199254740991 then raise exception 'Product amounts/count must be valid integers.' using errcode='23514'; end if; end loop;
 if (p_input->>'expected_image_count')::numeric not between 1 and 6 then raise exception 'Expected image count must be between 1 and 6.' using errcode='23514'; end if;
 select * into v from jsonb_populate_record(null::public.listings,p_input);
 if marketplace_private.shop_profile_text_length(v.title) not between 1 and 120 or marketplace_private.shop_profile_text_length(v.description)>5000 or v.currency<>'CAD' or v.expected_image_count not between 1 and 6 or (v.pickup_area is not null and marketplace_private.shop_profile_text_length(v.pickup_area) not between 1 and 120) or v.preferred_fulfillment not in('ON_CAMPUS','DELIVERY') or v.preferred_payment_mode not in('uu_pay','external','in_person','interac_etransfer') or (v.preferred_fulfillment='DELIVERY' and v.preferred_payment_mode not in('uu_pay','interac_etransfer')) then raise exception 'Check the product fields.' using errcode='23514'; end if;
 if v.meeting_location_detail is not null and (char_length(v.meeting_location_detail) not between 1 and 100 or v.meeting_location_detail<>btrim(v.meeting_location_detail)) then raise exception 'Check the Location detail.' using errcode='23514'; end if;
 if v.preferred_fulfillment='DELIVERY' then
  if v.meeting_area is not null or v.meeting_location is not null or v.meeting_location_provider is not null or v.meeting_place_id is not null or v.meeting_location_detail is not null then raise exception 'Delivery listings cannot include Meeting location data.' using errcode='23514'; end if;
 elsif v.meeting_area not in('ON_CAMPUS','OTHER') or v.meeting_location is null or v.meeting_location_provider<>'google' or not marketplace_private.valid_meeting_reference(v.meeting_location_provider,v.meeting_place_id) then
  raise exception 'A valid Google Meeting place and area are required.' using errcode='23514';
 end if;
 perform 1 from public.shops where owner_id=actor for key share; if not found then raise exception 'Owned Shop required.' using errcode='42501'; end if;
 insert into public.listings(id,seller_id,listing_channel,title,description,price_cents,currency,category,subcategory,condition,pickup_area,expected_image_count,preferred_payment_mode,preferred_fulfillment,meeting_area,meeting_location,meeting_location_provider,meeting_place_id,meeting_location_detail,estimated_delivery_fee_cents)
 values(p_client_action_id,actor,'shop',v.title,v.description,v.price_cents,v.currency,v.category,v.subcategory,v.condition,v.pickup_area,v.expected_image_count,v.preferred_payment_mode,v.preferred_fulfillment,v.meeting_area,v.meeting_location,v.meeting_location_provider,v.meeting_place_id,v.meeting_location_detail,v.estimated_delivery_fee_cents) on conflict(id) do nothing;
 select * into prior from public.listings where id=p_client_action_id for update;
 if prior.seller_id is distinct from actor or prior.listing_channel<>'shop' or not(to_jsonb(prior) @> p_input) then raise exception 'Conflicting product creation retry.' using errcode='23505'; end if;
 perform marketplace_private.initialize_shop_inventory(prior.id);
 return prior.id;
end;$$;
revoke all on function public.marketplace_create_shop_listing(jsonb,uuid) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_create_shop_listing(jsonb,uuid) to authenticated;

-- Public Shop browsing retains its existing lifecycle filters.  It receives
-- only a non-sensitive availability state; quantities, reservations, audit,
-- threshold, and revision remain in marketplace_private.
create or replace function marketplace_private.public_shop_product(p_listing public.listings) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_strip_nulls(jsonb_build_object('id',p_listing.id,'listingChannel','shop','title',p_listing.title,
  'description',p_listing.description,'price',p_listing.price_cents,'currency',p_listing.currency,
  'category',p_listing.category,'subcategory',p_listing.subcategory,'condition',p_listing.condition,
  'preferredPaymentMode',p_listing.preferred_payment_mode,'preferredFulfillment',p_listing.preferred_fulfillment,
  'meetingArea',p_listing.meeting_area,
  'meetingLocation',case when p_listing.meeting_location is not null then jsonb_build_object('label',p_listing.meeting_location) else null end,
  'meetingLocationDetail',p_listing.meeting_location_detail,
  'estimatedDeliveryFeeCents',p_listing.estimated_delivery_fee_cents,'status',p_listing.status,
  'inventoryStatus',case when coalesce(i.available_quantity,0)<=0 then 'out_of_stock'
    when i.low_stock_threshold>0 and i.available_quantity<=i.low_stock_threshold then 'low_stock'
    else 'in_stock' end,
  'createdAt',p_listing.created_at,'updatedAt',p_listing.updated_at,'publishedAt',p_listing.published_at,
  'seller',jsonb_build_object('id',p_listing.seller_id,'displayName',p.username,
    'uwoEmailVerified',marketplace_private.is_uwo_email_verified(p_listing.seller_id)),
  'shop',jsonb_build_object('id',s.id,'shopName',s.name,'username',p.username),
  'photoUrls',(select coalesce(jsonb_agg('/api/listing-media/'||image.id::text order by image.slot),'[]'::jsonb)
   from public.listing_images image where image.listing_id=p_listing.id and image.owner_id=p_listing.seller_id and image.ready)))
 from public.profiles p join public.shops s on s.owner_id=p.id
 left join marketplace_private.shop_inventory i on i.listing_id=p_listing.id and i.shop_id=s.id and i.owner_id=p_listing.seller_id
 where p.id=p_listing.seller_id;
$$;
revoke all on function marketplace_private.public_shop_product(public.listings) from public,anon,authenticated,service_role;

commit;
-- ============================================================================
-- END: supabase/migrations/20261116114008_shop_inventory_integration.sql
-- ============================================================================

-- ============================================================================
-- BEGIN: supabase/migrations/20261116213724_shop_listing_archive_lifecycle.sql
-- ============================================================================
-- C4: Shop-only archival preserves C2 inventory/audit retention without
-- introducing an invalid Listing status or changing the existing Order model.
begin;

alter table public.listings add column archived_at timestamptz;
alter table public.listings add constraint listings_shop_archive_only
  check (archived_at is null or listing_channel = 'shop');
create index listings_shop_archived_owner on public.listings(seller_id, archived_at)
  where listing_channel = 'shop' and archived_at is not null;
revoke update(archived_at) on public.listings from authenticated;

-- A normal client never has UPDATE permission for archived_at. This trigger is
-- a second fence for privileged code paths: only the archive RPC below sets the
-- transaction-local marker, and an archived Shop product cannot be reopened or
-- materially edited by a generic Listing update.
create function marketplace_private.guard_shop_listing_archive()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.archived_at is distinct from old.archived_at then
    if old.listing_channel <> 'shop' or old.archived_at is not null
      or new.archived_at is null
      or current_setting('marketplace_private.shop_archive_transition', true) <> 'archive' then
      raise exception 'Shop archive lifecycle is protected.' using errcode='42501';
    end if;
  elsif old.archived_at is not null
    and (to_jsonb(new) - array['updated_at','search_text'])
      is distinct from (to_jsonb(old) - array['updated_at','search_text']) then
    raise exception 'Archived Shop products cannot be edited.' using errcode='42501';
  end if;
  return new;
end;$$;

create trigger listings_shop_archive_guard
before update on public.listings
for each row execute function marketplace_private.guard_shop_listing_archive();

create function public.marketplace_archive_shop_listing(p_listing_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); l public.listings; s public.shops;
begin
  if actor is null or not coalesce(marketplace_private.is_verified_user(),false)
    or not coalesce(marketplace_private.is_shop_operator(actor),false) then
    raise exception 'Approved Shop account required.' using errcode='42501';
  end if;
  select * into s from public.shops where owner_id=actor for key share;
  if not found then raise exception 'Owned Shop required.' using errcode='42501'; end if;
  select * into l from public.listings where id=p_listing_id for update;
  if not found or l.listing_channel<>'shop' or l.seller_id is distinct from actor then
    raise exception 'Owned Shop product required.' using errcode='42501';
  end if;
  if l.archived_at is not null then
    return jsonb_build_object('listingId',l.id,'archived',true,'idempotent',true,'archivedAt',l.archived_at);
  end if;
  if l.published_at is null or l.status<>'available' or l.reserved_order_id is not null then
    raise exception 'Only a published available Shop product can be archived.' using errcode='23514';
  end if;
  perform 1 from marketplace_private.shop_inventory i
    where i.listing_id=l.id and i.shop_id=s.id and i.owner_id=actor for key share;
  if not found then raise exception 'Inventory is not initialized for this Shop product.' using errcode='23514'; end if;
  perform set_config('marketplace_private.shop_archive_transition','archive',true);
  update public.listings set archived_at=clock_timestamp() where id=l.id returning * into l;
  return jsonb_build_object('listingId',l.id,'archived',true,'idempotent',false,'archivedAt',l.archived_at);
end;$$;

-- All ordinary public reads honour the archive marker. Owner reads retain their
-- existing policy and the owner repository separately hides archived products
-- from the normal Manage Products collection.
drop policy if exists listings_public_read on public.listings;
create policy listings_public_read on public.listings for select
using (published_at is not null and status='available' and archived_at is null);
drop policy if exists images_public_read on public.listing_images;
create policy images_public_read on public.listing_images for select using (
  ready and exists(select 1 from public.listings l where l.id=listing_id
    and l.published_at is not null and l.status='available' and l.archived_at is null)
);

-- Prevent new direct transaction records after archival. This does not rewrite
-- Order/Offer state machines or existing historical conversations/orders.
create function marketplace_private.reject_archived_shop_transaction()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if exists(select 1 from public.listings l
    where l.id=new.listing_id and l.listing_channel='shop' and l.archived_at is not null) then
    raise exception 'Archived Shop products cannot receive new transactions.' using errcode='23514';
  end if;
  return new;
end;$$;

create trigger order_requests_reject_archived_shop_listing
before insert on public.order_requests
for each row execute function marketplace_private.reject_archived_shop_transaction();
create trigger orders_reject_archived_shop_listing
before insert on public.orders
for each row execute function marketplace_private.reject_archived_shop_transaction();

-- The current verified Shop-contact entry point and its conversation identity
-- trigger must not create a fresh conversation for an archived product.
create or replace function marketplace_private.protect_conversation_identity() returns trigger
language plpgsql security definer set search_path='' as $$
declare source public.listings;
begin
 if tg_op='INSERT' then
  if auth.uid() is null or not coalesce(marketplace_private.is_verified_user(),false)
   or new.buyer_id is distinct from auth.uid() or new.seller_id is null or new.listing_id is null
   or new.listing_origin_id is distinct from new.listing_id then
   raise exception 'Verified buyer and real listing participants required.' using errcode='42501'; end if;
  select * into source from public.listings l where l.id=new.listing_id for share;
  if not found or source.published_at is null or source.status<>'available' or source.archived_at is not null
   or source.seller_id is distinct from new.seller_id or new.buyer_id=source.seller_id then
   raise exception 'Only another seller''s published available listing can start a conversation.' using errcode='23514'; end if;
  new.listing_title_snapshot:=source.title; new.listing_price_cents_snapshot:=source.price_cents;
  new.listing_currency_snapshot:=source.currency; new.listing_category_snapshot:=source.category;
  new.listing_channel_snapshot:=source.listing_channel; new.shop_name_snapshot:=null;
  if source.listing_channel='shop' then
   select name into new.shop_name_snapshot from public.shops where owner_id=source.seller_id for share;
   if not found or marketplace_private.shop_profile_text_length(new.shop_name_snapshot) not between 1 and 40 then
    raise exception 'Shop profile required for Shop Conversation.' using errcode='23514'; end if;
  end if;
  new.created_at:=clock_timestamp(); new.updated_at:=now(); new.last_message_at:=null;
  new.last_message_sequence:=0; new.buyer_last_read_sequence:=0; new.seller_last_read_sequence:=0;
  return new;
 end if;
 if row(new.id,new.listing_origin_id,new.created_at,new.listing_title_snapshot,new.listing_price_cents_snapshot,new.listing_currency_snapshot,new.listing_category_snapshot,new.listing_channel_snapshot,new.shop_name_snapshot)
  is distinct from row(old.id,old.listing_origin_id,old.created_at,old.listing_title_snapshot,old.listing_price_cents_snapshot,old.listing_currency_snapshot,old.listing_category_snapshot,old.listing_channel_snapshot,old.shop_name_snapshot)
 then raise exception 'Conversation identity and listing snapshot are immutable.' using errcode='23514'; end if;
 if new.listing_id is distinct from old.listing_id and not (new.listing_id is null and not exists(select 1 from public.listings l where l.id=old.listing_id)) then
  raise exception 'The live listing reference cannot be reassigned.' using errcode='23514'; end if;
 if new.buyer_id is distinct from old.buyer_id and not (new.buyer_id is null and not exists(select 1 from public.profiles p where p.id=old.buyer_id)) then
  raise exception 'The buyer cannot be reassigned.' using errcode='23514'; end if;
 if new.seller_id is distinct from old.seller_id and not (new.seller_id is null and not exists(select 1 from public.profiles p where p.id=old.seller_id)) then
  raise exception 'The seller cannot be reassigned.' using errcode='23514'; end if;
 if new.buyer_last_read_sequence<old.buyer_last_read_sequence or new.seller_last_read_sequence<old.seller_last_read_sequence then
  raise exception 'Read watermarks cannot move backwards.' using errcode='23514'; end if;
 return new;
end;$$;

create or replace function public.marketplace_find_or_create_conversation(p_listing_id uuid)
returns public.conversations language plpgsql security definer set search_path='' as $$
declare source public.listings; target public.conversations; actor uuid:=auth.uid();
begin
 if actor is null or not coalesce(marketplace_private.is_verified_user(),false) then
  raise exception 'Verified email required.' using errcode='42501'; end if;
 select * into target from public.conversations where listing_origin_id=p_listing_id and buyer_id=actor;
 if found then return target; end if;
 select * into source from public.listings l where l.id=p_listing_id for share;
 if not found or source.published_at is null or source.status<>'available' or source.archived_at is not null then
  raise exception 'A published available listing is required.' using errcode='23514'; end if;
 if source.seller_id=actor then raise exception 'You cannot start a conversation with yourself.' using errcode='23514'; end if;
 insert into public.conversations(listing_origin_id,listing_id,buyer_id,seller_id,listing_title_snapshot,listing_price_cents_snapshot,listing_currency_snapshot,listing_category_snapshot)
 values(source.id,source.id,actor,source.seller_id,source.title,source.price_cents,source.currency,source.category)
 on conflict on constraint conversations_identity do nothing returning * into target;
 if not found then
  select * into target from public.conversations c where c.listing_origin_id=source.id and c.buyer_id=actor and c.seller_id=source.seller_id;
  if not found then raise exception 'Retry conversation creation after concurrent change.' using errcode='40001'; end if;
 end if;
 return target;
end;$$;

-- Public Shop and Shop-favorite SECURITY DEFINER projections bypass RLS, so
-- they explicitly apply the same marker before pagination and direct lookup.
create or replace function marketplace_private.public_shop_profile(p_shop public.shops) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_strip_nulls(jsonb_build_object('id',p_shop.id,'sellerProfileId',p.id,'username',p.username,
 'shopName',p_shop.name,'category',p_shop.category,'description',p_shop.description,
 'badgeTier',marketplace_private.public_shop_eligibility(p.id)->>'badgeTier',
 'avatarUrl',case when p.avatar_path is not null then '/api/profile/avatar/'||p.id::text else null end,
 'imageUrl',(select '/api/listing-media/'||i.id::text from public.listings l join public.listing_images i on i.listing_id=l.id
  where l.seller_id=p.id and l.listing_channel='shop' and l.published_at is not null and l.status='available' and l.archived_at is null
   and i.ready and i.owner_id=p.id order by l.created_at desc,l.id,i.slot limit 1)))
 from public.profiles p where p.id=p_shop.owner_id and p.username is not null;
$$;

create or replace function public.marketplace_public_shop_products(p_query jsonb default '{}') returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare q jsonb;rows jsonb;size integer;page integer;target public.listings;shop_owner uuid;delay integer;
begin
 q:=marketplace_private.public_shop_query(p_query,array['page','pageSize','id','username','search','sort','category']);
 size:=(q->>'pageSize')::integer;page:=(q->>'page')::integer;
 if q ? 'id' then
  select * into target from public.listings where id=(q->>'id')::uuid and listing_channel='shop' and published_at is not null and archived_at is null;
  if not found then return jsonb_build_object('state','not_found');end if;
  if marketplace_private.public_shop_eligibility(target.seller_id) is null then return jsonb_build_object('state','unavailable');end if;
  if target.status<>'available' then return jsonb_build_object('state','not_found');end if;
  return jsonb_build_object('state','available','listing',marketplace_private.public_shop_product(target),
   'refreshAfterMs',marketplace_private.public_shop_eligibility(target.seller_id)->'refreshAfterMs');
 end if;
 if q ? 'username' then
  select p.id into shop_owner from public.profiles p join public.shops s on s.owner_id=p.id where p.username_normalized=lower(q->>'username');
  if shop_owner is null then return jsonb_build_object('state','not_found');end if;
  if marketplace_private.public_shop_eligibility(shop_owner) is null then return jsonb_build_object('state','unavailable');end if;
 end if;
 select coalesce(jsonb_agg(x.data order by x.position),'[]'::jsonb),coalesce(min(x.delay),30000) into rows,delay from (
  select marketplace_private.public_shop_product(l) data,(e.value->>'refreshAfterMs')::integer delay,
   row_number() over(order by case when q->>'sort'='price-low' then l.price_cents end,
    case when q->>'sort'='price-high' then l.price_cents end desc,l.created_at desc,l.id) position
  from public.listings l join public.shops s on s.owner_id=l.seller_id join public.profiles p on p.id=s.owner_id
  cross join lateral(select marketplace_private.public_shop_eligibility(s.owner_id) value) e
  where l.listing_channel='shop' and l.published_at is not null and l.status='available' and l.archived_at is null and e.value is not null and p.username is not null
   and (shop_owner is null or l.seller_id=shop_owner)
   and (not(q ? 'category') or l.category=q->>'category')
   and (not(q ? 'search') or position(lower(q->>'search') in lower(l.title||' '||l.description))>0)
  order by position offset (page-1)*size limit size+1
 ) x;
 return jsonb_build_object('state','available','listings',(select coalesce(jsonb_agg(v order by n),'[]'::jsonb) from jsonb_array_elements(rows) with ordinality a(v,n) where n<=size),
  'page',page,'hasNextPage',jsonb_array_length(rows)>size,'refreshAfterMs',delay);
end;$$;

create or replace function public.marketplace_public_shop_image(p_image_id uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('id',i.id,'listing_id',i.listing_id,'owner_id',i.owner_id,'path',i.path,'storage_bucket',i.storage_bucket,'ready',i.ready,
 'listings',jsonb_build_object('id',l.id,'seller_id',l.seller_id,'published_at',l.published_at,'status',l.status,'listing_channel',l.listing_channel))
 from public.listing_images i join public.listings l on l.id=i.listing_id join public.shops s on s.owner_id=l.seller_id
 where i.id=p_image_id and i.owner_id=l.seller_id and i.ready and l.listing_channel='shop'
 and l.published_at is not null and l.status='available' and l.archived_at is null and marketplace_private.public_shop_eligibility(l.seller_id) is not null;
$$;

create or replace function public.marketplace_favorite_shop_products(p_query jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=auth.uid();page integer;page_size integer;selected_shop uuid;rows jsonb;available_shops jsonb;delay integer;
begin
 if actor is null or not coalesce(marketplace_private.is_verified_user(),false) then raise exception 'Verified account required.' using errcode='42501'; end if;
 if jsonb_typeof(p_query)<>'object' or exists(select 1 from jsonb_object_keys(p_query) key where key not in('page','pageSize','shopId')) then raise exception 'Invalid Shop favorites query.' using errcode='23514'; end if;
 page:=coalesce((p_query->>'page')::integer,1);page_size:=coalesce((p_query->>'pageSize')::integer,20);
 if page<1 or page_size<1 or page_size>100 then raise exception 'Invalid Shop favorites page.' using errcode='23514'; end if;
 if p_query ? 'shopId' then
  if (p_query->>'shopId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'Invalid Shop identity.' using errcode='23514'; end if;
  selected_shop:=(p_query->>'shopId')::uuid;
 end if;
 select coalesce(jsonb_agg(shop_identity order by shop_name,username),'[]'::jsonb) into available_shops from (
  select distinct s.name shop_name,p.username username,jsonb_build_object('id',s.id,'shopName',s.name,'username',p.username) shop_identity
  from public.listing_favorites f join public.listings l on l.id=f.listing_id join public.shops s on s.owner_id=l.seller_id join public.profiles p on p.id=s.owner_id
  cross join lateral(select marketplace_private.public_shop_eligibility(s.owner_id) value) eligibility
  where f.user_id=actor and l.seller_id<>actor and l.listing_channel='shop' and l.published_at is not null and l.status='available' and l.archived_at is null and p.username is not null and eligibility.value is not null
 ) eligible_shops;
 select coalesce(jsonb_agg(payload order by position),'[]'::jsonb),coalesce(min(refresh_after_ms),30000) into rows,delay from (
  select jsonb_build_object('listing',marketplace_private.public_shop_product(l),'shop',jsonb_build_object('id',s.id,'shopName',s.name,'username',p.username)) payload,
   (eligibility.value->>'refreshAfterMs')::integer refresh_after_ms,row_number() over(order by l.created_at desc,l.id) position
  from public.listing_favorites f join public.listings l on l.id=f.listing_id join public.shops s on s.owner_id=l.seller_id join public.profiles p on p.id=s.owner_id
  cross join lateral(select marketplace_private.public_shop_eligibility(s.owner_id) value) eligibility
  where f.user_id=actor and l.seller_id<>actor and l.listing_channel='shop' and l.published_at is not null and l.status='available' and l.archived_at is null and p.username is not null and eligibility.value is not null and (selected_shop is null or s.id=selected_shop)
  order by position offset (page-1)*page_size limit page_size+1
 ) paged;
 return jsonb_build_object('items',(select coalesce(jsonb_agg(value order by ordinal),'[]'::jsonb) from jsonb_array_elements(rows) with ordinality item(value,ordinal) where ordinal<=page_size),'shops',available_shops,'page',page,'hasNextPage',jsonb_array_length(rows)>page_size,'refreshAfterMs',greatest(100,least(30000,delay)));
end;$$;

revoke all on function marketplace_private.guard_shop_listing_archive(), marketplace_private.reject_archived_shop_transaction() from public,anon,authenticated,service_role;
revoke all on function public.marketplace_archive_shop_listing(uuid) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_archive_shop_listing(uuid) to authenticated;

commit;
-- ============================================================================
-- END: supabase/migrations/20261116213724_shop_listing_archive_lifecycle.sql
-- ============================================================================

