-- Offer Delivery contract. Apply only AFTER shared_offer_agreement.review.sql.
-- No historical migration rewritten; no payment/provider action. Review/test before remote deployment.
begin;
do $$
declare item record;
begin
 for item in select * from (values
 ('marketplace_private.validate_offer_terms(jsonb,timestamptz)','d01a68125dd9e87232fa50e81dfc0ac2'),
 ('marketplace_private.normalize_checkout_address(jsonb,jsonb)','64c2af2513d3c3ea5c7ac5c953371e00'),
 ('marketplace_private.initialize_delivery_checkout()','2cfcf6312b4597242221b6186f1e5b10'),
 ('public.marketplace_save_delivery_address(uuid,jsonb)','047a47b82c3ef9eee6a0659df3f727a2'),
 ('marketplace_private.normalize_delivery_area(jsonb)','2d142f86da6ef53a18ac53206450acb0'),
 ('marketplace_private.normalize_offer_terms(jsonb)','df10065a6dac5c1daadbbb684a0399d2')
 ) v(signature,expected) loop
  if md5(pg_get_functiondef(to_regprocedure(item.signature))) is distinct from item.expected then
   raise exception 'Delivery baseline mismatch: %',item.signature;
  end if;
 end loop;
 if to_regclass('marketplace_private.offer_agreement_confirmations') is null
 or to_regprocedure('public.marketplace_confirm_offer_agreement(uuid)') is null then
  raise exception 'Shared Agreement must be installed before the Delivery contract.';
 end if;
end $$;
create function pg_temp.uu_delivery_replace(p_sig text,p_old text,p_new text) returns void language plpgsql as $$
declare d text;n int;
begin
 d:=replace(pg_get_functiondef(to_regprocedure(p_sig)),chr(13),'');
 n:=(length(d)-length(replace(d,p_old,'')))/length(p_old);
 if n<>1 then raise exception 'Delivery anchor mismatch: % (% occurrences)',p_sig,n;end if;
 execute replace(d,p_old,p_new);
end $$;
create function marketplace_private.delivery_date_value(v text) returns date
language plpgsql immutable set search_path='' as $$
begin
 if v is null or v !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or left(v,4)='0000' then return null;end if;
 return make_date(substring(v,1,4)::integer,substring(v,6,2)::integer,substring(v,9,2)::integer);
exception when datetime_field_overflow or invalid_datetime_format then return null;
end $$;
create function marketplace_private.delivery_dates_valid(v jsonb,at_time timestamptz default null) returns boolean
language sql immutable set search_path='' as $$
 select coalesce(jsonb_typeof(v->'dispatch_date')='string' and jsonb_typeof(v->'estimated_arrival_date')='string'
  and marketplace_private.delivery_date_value(v->>'estimated_arrival_date')>=marketplace_private.delivery_date_value(v->>'dispatch_date')
  and (at_time is null or marketplace_private.delivery_date_value(v->>'dispatch_date')>=(at_time at time zone 'America/Toronto')::date),false);
$$;
-- New writes require both dates. Existing frozen records remain readable and valid.
select pg_temp.uu_delivery_replace('marketplace_private.validate_offer_terms(jsonb,timestamptz)',
 $a$keys:=keys||array['delivery_fee_cents','delivery_method','delivery_area'];$a$,
 $a$keys:=keys||array['delivery_fee_cents','delivery_method','delivery_area','dispatch_date','estimated_arrival_date'];$a$);
select pg_temp.uu_delivery_replace('marketplace_private.validate_offer_terms(jsonb,timestamptz)',
 $a$perform marketplace_private.normalize_delivery_area(v->'delivery_area');$a$,
 $a$perform marketplace_private.normalize_delivery_area(v->'delivery_area');
  if (at_time is not null or v?'dispatch_date' or v?'estimated_arrival_date') and not marketplace_private.delivery_dates_valid(v,at_time) then
   raise exception 'Choose valid dispatch and estimated arrival dates (Toronto).' using errcode='23514';end if;$a$);
-- The accepted delivery area includes the city, not merely the postal prefix and province.
select pg_temp.uu_delivery_replace('marketplace_private.normalize_checkout_address(jsonb,jsonb)',
 $a$or left(code,3) is distinct from area->>'postal_prefix' then$a$,
 $a$or left(code,3) is distinct from area->>'postal_prefix'
 or lower(regexp_replace(city,'[[:space:]]+',' ','g')) is distinct from lower(regexp_replace(btrim(area->>'city_label'),'[[:space:]]+',' ','g')) then$a$);
-- Extend the existing private Checkout contract. Optional contact fields remain private.
select pg_temp.uu_delivery_replace('marketplace_private.normalize_checkout_address(jsonb,jsonb)',
 $a$'recipient_name','instructions'$a$,$a$'recipient_name','instructions','phone'$a$);
select pg_temp.uu_delivery_replace('marketplace_private.normalize_checkout_address(jsonb,jsonb)',
 $a$or (v?'instructions' and jsonb_typeof(v->'instructions') is distinct from 'string') then$a$,
 $a$or (v?'phone' and jsonb_typeof(v->'phone') is distinct from 'string')
 or (v?'instructions' and jsonb_typeof(v->'instructions') is distinct from 'string') then$a$);
select pg_temp.uu_delivery_replace('marketplace_private.normalize_checkout_address(jsonb,jsonb)',
 $a$or char_length(coalesce(v->>'instructions',''))>1000 then$a$,
 $a$or char_length(coalesce(v->>'instructions',''))>1000
 or (coalesce(btrim(v->>'phone'),'')<>'' and (btrim(v->>'phone') !~ '^\+?[0-9 ().-]{7,40}$' or char_length(regexp_replace(v->>'phone','[^0-9]','','g')) not between 7 and 15))
 or coalesce(v->>'recipient_name','') ~ '[[:cntrl:]]' or coalesce(v->>'instructions','') ~ '[[:cntrl:]]' then$a$);
-- New verified address writes require a recipient. Historical saved addresses are not rewritten.
create function marketplace_private.require_delivery_recipient(a jsonb) returns void language plpgsql immutable set search_path='' as $$
begin
 if char_length(btrim(coalesce(a->>'recipient_name',''))) not between 1 and 120 then
  raise exception 'Recipient name required.' using errcode='23514';
 end if;
end $$;
revoke all on function marketplace_private.require_delivery_recipient(jsonb) from public,anon,authenticated,service_role;
-- Separate private address records, never in shared Offer terms or Realtime payloads.
create table marketplace_private.offer_delivery_addresses (
 offer_id uuid primary key references public.order_requests(id) on delete restrict,
 buyer_id uuid not null references public.profiles(id) on delete cascade,
 terms_digest bytea not null check(octet_length(terms_digest)=32),
 place_id text not null check(char_length(place_id) between 6 and 256 and place_id ~ '^[A-Za-z0-9_-]+$'),
 address jsonb not null check(jsonb_typeof(address)='object'),
 verified_at timestamptz not null default clock_timestamp()
);
create table marketplace_private.offer_delivery_address_proofs (
 actor_id uuid not null references public.profiles(id) on delete cascade,
 command_id uuid not null,
 conversation_id uuid not null references public.conversations(id) on delete cascade,
 terms_digest bytea not null check(octet_length(terms_digest)=32),
 input_digest bytea not null check(octet_length(input_digest)=32),
 place_id text,
 address jsonb,
 expires_at timestamptz not null,
 consumed_at timestamptz,
 primary key(actor_id,command_id),
 check((consumed_at is null and place_id is not null and address is not null) or (consumed_at is not null and place_id is null and address is null))
);
create table marketplace_private.checkout_address_proofs (
 order_id uuid not null references public.orders(id) on delete cascade,
 buyer_id uuid not null references public.profiles(id) on delete cascade,
 address_digest bytea not null check(octet_length(address_digest)=32),
 expires_at timestamptz not null,
 primary key(order_id,buyer_id,address_digest)
);
alter table marketplace_private.offer_delivery_addresses enable row level security;
alter table marketplace_private.offer_delivery_address_proofs enable row level security;
alter table marketplace_private.checkout_address_proofs enable row level security;
revoke all on marketplace_private.offer_delivery_addresses,marketplace_private.offer_delivery_address_proofs,marketplace_private.checkout_address_proofs from public,anon,authenticated,service_role;
-- Service-only trust boundary: Next verifies Google Place Details and provides the authenticated Buyer identity.
-- No browser-supplied 'verified' boolean and no exposed direct writes.
create function public.marketplace_stage_offer_delivery_address(p_actor uuid,p_conversation_id uuid,p_command_id uuid,p_terms jsonb,p_place_id text,p_address jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare c public.conversations; v jsonb; a jsonb; d bytea; h bytea; prior marketplace_private.offer_delivery_address_proofs;
begin
 select * into c from public.conversations where id=p_conversation_id;
 if c.id is null or c.buyer_id is distinct from p_actor or p_command_id is null or p_actor is null
 or not exists(select 1 from auth.users u where u.id=p_actor and u.email_confirmed_at is not null) then raise exception 'Verified Buyer required.' using errcode='42501';end if;
 if p_place_id is null or char_length(p_place_id) not between 6 and 256 or p_place_id !~ '^[A-Za-z0-9_-]+$' then raise exception 'Valid Google Place required.' using errcode='23514';end if;
 v:=marketplace_private.normalize_offer_terms(jsonb_build_object('payment_mode','uu_pay','payment_mode_version',1)||p_terms);
 if v->>'fulfillment' is distinct from 'delivery' then raise exception 'Delivery Offer required.' using errcode='23514';end if;
 perform marketplace_private.validate_offer_terms(v);
 a:=marketplace_private.normalize_checkout_address(p_address,v->'delivery_area');
 perform marketplace_private.require_delivery_recipient(a);
 d:=sha256(convert_to(v::text,'UTF8'));
 h:=sha256(convert_to(jsonb_build_array(p_conversation_id,d::text,p_place_id,a)::text,'UTF8'));
 delete from marketplace_private.offer_delivery_address_proofs where consumed_at is null and expires_at<clock_timestamp() and (actor_id,command_id)<>(p_actor,p_command_id);
 insert into marketplace_private.offer_delivery_address_proofs(actor_id,command_id,conversation_id,terms_digest,input_digest,place_id,address,expires_at)
 values(p_actor,p_command_id,p_conversation_id,d,h,p_place_id,a,clock_timestamp()+interval '15 minutes') on conflict(actor_id,command_id) do nothing;
 select * into prior from marketplace_private.offer_delivery_address_proofs where actor_id=p_actor and command_id=p_command_id for update;
 if prior.input_digest is distinct from h then raise exception 'Action UUID reused with different private address.' using errcode='23505';end if;
 if prior.consumed_at is null then update marketplace_private.offer_delivery_address_proofs set expires_at=clock_timestamp()+interval '15 minutes' where actor_id=p_actor and command_id=p_command_id;end if;
end $$;
revoke all on function public.marketplace_stage_offer_delivery_address(uuid,uuid,uuid,jsonb,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_stage_offer_delivery_address(uuid,uuid,uuid,jsonb,text,jsonb) to service_role;
-- The actual submission transaction consumes the proof and binds it to the immutable Offer version.
-- Seller can propose a coarse area, but cannot set/read the buyer address. A comparison may inherit a matching prior address.
create function marketplace_private.bind_offer_delivery_address() returns trigger language plpgsql security definer set search_path='' as $$
declare cmd marketplace_private.offer_commands; proof marketplace_private.offer_delivery_address_proofs; inherited marketplace_private.offer_delivery_addresses; d bytea; source_id uuid;
begin
 if new.protocol_version<>2 or new.offer_terms->>'fulfillment' is distinct from 'delivery' then return new;end if;
 select * into cmd from marketplace_private.offer_commands where offer_id=new.id and action='create';
 if cmd.offer_id is null or cmd.actor_key is distinct from new.sender_user_id then raise exception 'Delivery Offer command required.' using errcode='23514';end if;
 d:=sha256(convert_to(new.offer_terms::text,'UTF8'));
 if new.sender_user_id=new.buyer_id then
  select * into proof from marketplace_private.offer_delivery_address_proofs where actor_id=new.buyer_id and command_id=cmd.idempotency_key for update;
  if found then
   if proof.conversation_id is distinct from new.conversation_id or proof.terms_digest is distinct from d or proof.consumed_at is not null or proof.expires_at<=clock_timestamp() then raise exception 'Delivery address verification expired or belongs to another Offer.' using errcode='23514';end if;
   insert into marketplace_private.offer_delivery_addresses(offer_id,buyer_id,terms_digest,place_id,address) values(new.id,new.buyer_id,d,proof.place_id,proof.address);
   update marketplace_private.offer_delivery_address_proofs set consumed_at=clock_timestamp(),place_id=null,address=null where actor_id=new.buyer_id and command_id=cmd.idempotency_key;
   return new;
  end if;
 end if;
 source_id:=coalesce(cmd.comparison_offer_id,cmd.previous_offer_id);
 select a.* into inherited from marketplace_private.offer_delivery_addresses a join public.order_requests prior on prior.id=a.offer_id
 where a.offer_id=source_id and a.buyer_id=new.buyer_id and prior.conversation_id=new.conversation_id
 and prior.offer_terms->'delivery_area'=new.offer_terms->'delivery_area'
 and a.terms_digest=sha256(convert_to(prior.offer_terms::text,'UTF8'));
 if found then
  insert into marketplace_private.offer_delivery_addresses(offer_id,buyer_id,terms_digest,place_id,address,verified_at)
  values(new.id,new.buyer_id,d,inherited.place_id,inherited.address,inherited.verified_at);
 elsif new.sender_user_id=new.buyer_id then
  raise exception 'Buyer must verify a private delivery address.' using errcode='23514';
 end if;
 return new;
end $$;
create trigger zz_offer_delivery_address_bound after insert on public.order_requests for each row execute function marketplace_private.bind_offer_delivery_address();
create function marketplace_private.offer_delivery_address_ready(r public.order_requests) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from marketplace_private.offer_delivery_addresses a where a.offer_id=r.id and a.buyer_id=r.buyer_id and a.terms_digest=sha256(convert_to(r.offer_terms::text,'UTF8')));
$$;
-- Buyer-only private read. Never project this object into history/notification/Agreement RPCs.
create function public.marketplace_offer_own_delivery_address(p_offer_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare r public.order_requests; a marketplace_private.offer_delivery_addresses;
begin
 if auth.uid() is null or not coalesce(marketplace_private.is_verified_user(),false) then raise exception 'Verified Buyer required.' using errcode='42501';end if;
 select * into r from public.order_requests where id=p_offer_id;
 if r.id is null or r.protocol_version<>2 or r.buyer_id is distinct from auth.uid() then raise exception 'Buyer Offer required.' using errcode='42501';end if;
 select * into a from marketplace_private.offer_delivery_addresses where offer_id=r.id and buyer_id=auth.uid() and terms_digest=sha256(convert_to(r.offer_terms::text,'UTF8'));
 if not found then return null;end if;
 return jsonb_build_object('placeId',a.place_id,'unit',coalesce(a.address->>'unit',''),'recipientName',coalesce(a.address->>'recipient_name',''),'phone',coalesce(a.address->>'phone',''),'instructions',coalesce(a.address->>'instructions',''),'street',a.address->>'street','city',a.address->>'city','provinceCode',a.address->>'province_code','postalCode',a.address->>'postal_code','countryCode',a.address->>'country_code');
end $$;
revoke all on function public.marketplace_offer_own_delivery_address(uuid) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_offer_own_delivery_address(uuid) to authenticated;
-- Setup in Agreement: only the actual Buyer, current Offer, agreed coarse area. Changes invalidate Buyer's own confirmation.
create function public.marketplace_set_offer_delivery_address(p_actor uuid,p_offer_id uuid,p_place_id text,p_address jsonb) returns void language plpgsql security definer set search_path='' as $$
declare r public.order_requests; prior marketplace_private.offer_delivery_addresses; a jsonb; d bytea;
begin
 if p_actor is null or not exists(select 1 from auth.users where id=p_actor and email_confirmed_at is not null) then raise exception 'Verified Buyer required.' using errcode='42501';end if;
 select * into r from public.order_requests where id=p_offer_id;
 if r.id is null or r.buyer_id is distinct from p_actor or r.protocol_version<>2 then raise exception 'Buyer Offer required.' using errcode='42501';end if;
 perform 1 from public.listings where id=r.listing_id for update;
 select * into r from public.order_requests where id=p_offer_id for update;
 if r.buyer_id is distinct from p_actor or r.offer_terms->>'fulfillment' is distinct from 'delivery' or marketplace_private.offer_agreement_block(r) is not null then raise exception 'Active Delivery Offer required.' using errcode='23505';end if;
 if p_place_id is null or char_length(p_place_id) not between 6 and 256 or p_place_id !~ '^[A-Za-z0-9_-]+$' then raise exception 'Valid Google Place required.' using errcode='23514';end if;
 a:=marketplace_private.normalize_checkout_address(p_address,r.offer_terms->'delivery_area');
 perform marketplace_private.require_delivery_recipient(a);
 d:=sha256(convert_to(r.offer_terms::text,'UTF8'));
 select * into prior from marketplace_private.offer_delivery_addresses where offer_id=r.id for update;
 if found and prior.terms_digest=d and prior.place_id=p_place_id and prior.address=a then return;end if;
 insert into marketplace_private.offer_delivery_addresses(offer_id,buyer_id,terms_digest,place_id,address) values(r.id,p_actor,d,p_place_id,a)
 on conflict(offer_id) do update set buyer_id=excluded.buyer_id,terms_digest=excluded.terms_digest,place_id=excluded.place_id,address=excluded.address,verified_at=clock_timestamp();
 update marketplace_private.offer_agreement_confirmations set buyer_confirmed_at=null where offer_id=r.id;
 perform marketplace_private.notify_order_history(r.conversation_id);
end $$;
revoke all on function public.marketplace_set_offer_delivery_address(uuid,uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_set_offer_delivery_address(uuid,uuid,text,jsonb) to service_role;
-- Agreement gating (latest Shared Agreement functions already installed). Missing private address only blocks Buyer confirmation and finalization.
select pg_temp.uu_delivery_replace('marketplace_private.offer_agreement_block(public.order_requests)',
 $a$return null;$a$,
 $a$if r.offer_terms->>'fulfillment'='delivery' then
  if not marketplace_private.delivery_dates_valid(r.offer_terms) then return 'delivery_dates_required';end if;
  if not marketplace_private.delivery_dates_valid(r.offer_terms,clock_timestamp()) then return 'delivery_dispatch_passed';end if;
 end if;
 return null;$a$);
select pg_temp.uu_delivery_replace('marketplace_private.offer_agreement_projection(public.order_requests)',
 $a$'blockReason',marketplace_private.offer_agreement_block(r)$a$,
 $a$'deliveryAddressReady',case when r.offer_terms->>'fulfillment'='delivery' then marketplace_private.offer_delivery_address_ready(r) else null end,'blockReason',marketplace_private.offer_agreement_block(r)$a$);
select pg_temp.uu_delivery_replace('public.marketplace_confirm_offer_agreement(uuid)',
 $a$if not marketplace_private.offer_financial_ready(r,role_name) then$a$,
 $a$if role_name='buyer' and r.offer_terms->>'fulfillment'='delivery' and not marketplace_private.offer_delivery_address_ready(r) then raise exception 'delivery_address_required' using errcode='23505';end if;
 if not marketplace_private.offer_financial_ready(r,role_name) then$a$);
select pg_temp.uu_delivery_replace('marketplace_private.offer_mutual_confirmed(public.order_requests)',
 $a$select exists(select 1 from marketplace_private.offer_agreement_confirmations$a$,
 $a$select (r.offer_terms->>'fulfillment' is distinct from 'delivery' or marketplace_private.offer_delivery_address_ready(r)) and exists(select 1 from marketplace_private.offer_agreement_confirmations$a$);
-- Existing Order insertion trigger seeds the private Checkout snapshot in the same transaction.
select pg_temp.uu_delivery_replace('marketplace_private.initialize_delivery_checkout()',
 $a$values(new.id,new.accepted_at+interval '12 hours');
 end if;
 end if;return new;$a$,
 $a$values(new.id,new.accepted_at+interval '12 hours');
 end if;
 update marketplace_private.delivery_checkouts c set address_snapshot=a.address
 from marketplace_private.offer_delivery_addresses a join public.order_requests r on r.id=a.offer_id
 where c.order_id=new.id and a.offer_id=new.request_id and a.buyer_id=new.buyer_id and a.terms_digest=sha256(convert_to(r.offer_terms::text,'UTF8'));
 if not found then raise exception 'Verified Offer delivery address required.' using errcode='23514';end if;
 end if;return new;$a$);
-- Checkout edit continues through the existing participant RPC and its original locks/deadline/frozen-state rules.
-- The trusted Google selection creates only an expiring digest; the actual RPC consumes it atomically.
create function public.marketplace_stage_checkout_address(p_actor uuid,p_order_id uuid,p_address jsonb) returns void language plpgsql security definer set search_path='' as $$
declare o public.orders; a jsonb; d bytea;
begin
 select * into o from public.orders where id=p_order_id;
 if o.id is null or o.buyer_id is distinct from p_actor or p_actor is null or o.order_protocol_version<>2 or o.terms_snapshot->'terms'->>'fulfillment' is distinct from 'delivery'
 or not exists(select 1 from auth.users where id=p_actor and email_confirmed_at is not null) then raise exception 'Verified Buyer Delivery Order required.' using errcode='42501';end if;
 a:=marketplace_private.normalize_checkout_address(p_address,o.terms_snapshot->'terms'->'delivery_area');
 perform marketplace_private.require_delivery_recipient(a);
 d:=sha256(convert_to(a::text,'UTF8'));
 delete from marketplace_private.checkout_address_proofs where expires_at<clock_timestamp();
 insert into marketplace_private.checkout_address_proofs(order_id,buyer_id,address_digest,expires_at) values(o.id,p_actor,d,clock_timestamp()+interval '10 minutes')
 on conflict(order_id,buyer_id,address_digest) do update set expires_at=excluded.expires_at;
end $$;
revoke all on function public.marketplace_stage_checkout_address(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_stage_checkout_address(uuid,uuid,jsonb) to service_role;
select pg_temp.uu_delivery_replace('public.marketplace_save_delivery_address(uuid,jsonb)',
 $a$update marketplace_private.delivery_checkouts set address_snapshot=v where order_id=o.id;$a$,
 $a$delete from marketplace_private.checkout_address_proofs where order_id=o.id and buyer_id=auth.uid() and address_digest=sha256(convert_to(v::text,'UTF8')) and expires_at>clock_timestamp();
 if not found then raise exception 'Verified Google checkout address required.' using errcode='23514';end if;
 update marketplace_private.delivery_checkouts set address_snapshot=v where order_id=o.id;$a$);
-- A fresh Google Place proof is required for every newly submitted Meeting Offer.
-- Historical Meeting offers/Orders remain unchanged. Private address fields never enter this table.
create table marketplace_private.offer_meeting_place_proofs (
 actor_id uuid not null references public.profiles(id) on delete cascade,
 command_id uuid not null,
 conversation_id uuid not null references public.conversations(id) on delete cascade,
 terms_digest bytea not null check(octet_length(terms_digest)=32),
 expires_at timestamptz not null,
 consumed_at timestamptz,
 primary key(actor_id,command_id)
);
alter table marketplace_private.offer_meeting_place_proofs enable row level security;
revoke all on marketplace_private.offer_meeting_place_proofs from public,anon,authenticated,service_role;
create function public.marketplace_stage_offer_meeting_place(p_actor uuid,p_conversation_id uuid,p_command_id uuid,p_terms jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare c public.conversations; v jsonb; d bytea; prior marketplace_private.offer_meeting_place_proofs;
begin
 select * into c from public.conversations where id=p_conversation_id;
 if c.id is null or p_actor is null or p_command_id is null or (p_actor is distinct from c.buyer_id and p_actor is distinct from c.seller_id)
 or not exists(select 1 from auth.users u where u.id=p_actor and u.email_confirmed_at is not null) then raise exception 'Verified participant required.' using errcode='42501';end if;
 v:=marketplace_private.normalize_offer_terms(jsonb_build_object('payment_mode','uu_pay','payment_mode_version',1)||p_terms);
 if v->>'fulfillment' is distinct from 'on_campus' or v->>'meetup_location_provider' is distinct from 'google' or char_length(coalesce(v->>'meetup_place_id','')) not between 6 and 256 or coalesce(v->>'meetup_place_id','') !~ '^[A-Za-z0-9_-]+$' then raise exception 'Google Meeting Place required.' using errcode='23514';end if;
 perform marketplace_private.validate_offer_terms(v);
 d:=sha256(convert_to(v::text,'UTF8'));
 delete from marketplace_private.offer_meeting_place_proofs where consumed_at is null and expires_at<clock_timestamp() and (actor_id,command_id)<>(p_actor,p_command_id);
 insert into marketplace_private.offer_meeting_place_proofs(actor_id,command_id,conversation_id,terms_digest,expires_at)
 values(p_actor,p_command_id,p_conversation_id,d,clock_timestamp()+interval '15 minutes') on conflict(actor_id,command_id) do nothing;
 select * into prior from marketplace_private.offer_meeting_place_proofs where actor_id=p_actor and command_id=p_command_id for update;
 if prior.conversation_id is distinct from p_conversation_id or prior.terms_digest is distinct from d then raise exception 'Action UUID reused with different Meeting terms.' using errcode='23505';end if;
 if prior.consumed_at is null then update marketplace_private.offer_meeting_place_proofs set expires_at=clock_timestamp()+interval '15 minutes' where actor_id=p_actor and command_id=p_command_id;end if;
end $$;
revoke all on function public.marketplace_stage_offer_meeting_place(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_stage_offer_meeting_place(uuid,uuid,uuid,jsonb) to service_role;
create function marketplace_private.bind_offer_meeting_place() returns trigger language plpgsql security definer set search_path='' as $$
declare cmd marketplace_private.offer_commands;
begin
 if new.protocol_version<>2 or new.offer_terms->>'fulfillment' is distinct from 'on_campus' then return new;end if;
 select * into cmd from marketplace_private.offer_commands where offer_id=new.id and action='create';
 if cmd.offer_id is null or cmd.actor_key is distinct from new.sender_user_id then raise exception 'Meeting Offer command required.' using errcode='23514';end if;
 update marketplace_private.offer_meeting_place_proofs set consumed_at=clock_timestamp()
 where actor_id=new.sender_user_id and command_id=cmd.idempotency_key and conversation_id=new.conversation_id
 and terms_digest=sha256(convert_to(new.offer_terms::text,'UTF8')) and consumed_at is null and expires_at>clock_timestamp();
 if not found then raise exception 'Verified Google Meeting Place required.' using errcode='23514';end if;
 return new;
end $$;
revoke all on function marketplace_private.bind_offer_meeting_place() from public,anon,authenticated,service_role;
create trigger zz_offer_meeting_place_bound after insert on public.order_requests for each row execute function marketplace_private.bind_offer_meeting_place();
-- Preserve existing changed-field labels/order and add only the two actual fields.
select pg_temp.uu_delivery_replace('marketplace_private.offer_changed_fields(jsonb,jsonb)',
 $a$(8,'Note',coalesce(current_terms->>'note','') is distinct from coalesce(baseline->>'note',''))$a$,
 $a$(11,'Dispatch date',current_terms->'dispatch_date' is distinct from baseline->'dispatch_date'),
 (12,'Estimated arrival date',current_terms->'estimated_arrival_date' is distinct from baseline->'estimated_arrival_date'),
 (8,'Note',coalesce(current_terms->>'note','') is distinct from coalesce(baseline->>'note',''))$a$);
revoke all on function marketplace_private.delivery_date_value(text),marketplace_private.delivery_dates_valid(jsonb,timestamptz),marketplace_private.bind_offer_delivery_address(),marketplace_private.offer_delivery_address_ready(public.order_requests) from public,anon,authenticated,service_role;
drop function pg_temp.uu_delivery_replace(text,text,text);
notify pgrst, 'reload schema';
commit;
