-- Zero-price Offer submission only. Order economics and payment providers remain unchanged.
begin;

create or replace function marketplace_private.validate_offer_terms(v jsonb, at_time timestamptz default null)
returns boolean language plpgsql immutable set search_path='' as $$
declare amount numeric; fee numeric; scheduled timestamptz; local_time timestamp; keys text[];
begin
 if v is null or jsonb_typeof(v)<>'object' then raise exception 'Offer terms required.' using errcode='23514';end if;
 if (v ? 'payment_mode') <> (v ? 'payment_mode_version')
 or (v ? 'payment_mode' and (jsonb_typeof(v->'payment_mode') is distinct from 'string'
 or v->>'payment_mode' not in('uu_pay','external','in_person','interac_etransfer')
 or v->'payment_mode_version' is distinct from '1'::jsonb))
 or (marketplace_private.payment_mode(v)='external' and v->>'fulfillment' is distinct from 'on_campus') then
 raise exception 'Invalid versioned payment mode.' using errcode='23514';end if;
 keys:=array['item_amount_cents','fulfillment','note','payment_mode','payment_mode_version'];
 if v->>'fulfillment'='on_campus' then keys:=keys||array['meetup_location','scheduled_at','meetup_location_provider','meetup_place_id'];
 elsif v->>'fulfillment'='delivery' then keys:=keys||array['delivery_fee_cents','delivery_method','delivery_area'];
 else raise exception 'Choose Meeting or Delivery.' using errcode='23514';end if;
 if (v-keys)<>'{}'::jsonb or jsonb_typeof(v->'item_amount_cents') is distinct from 'number'
 or (v ? 'note' and jsonb_typeof(v->'note') is distinct from 'string') then raise exception 'Unexpected Offer terms.' using errcode='23514';end if;
 amount:=(v->>'item_amount_cents')::numeric;
 if amount<>trunc(amount) or amount<0 or amount>9007199254740991 or char_length(coalesce(v->>'note',''))>1000 then raise exception 'Invalid Offer amount/note.' using errcode='23514';end if;
 if v->>'fulfillment'='on_campus' then
  if (v ? 'meetup_location_provider' and v->>'meetup_location_provider' is not null and not (v ? 'meetup_place_id'))
  or (v ? 'meetup_place_id' and v->>'meetup_place_id' is not null and not (v ? 'meetup_location_provider'))
  or not marketplace_private.valid_meeting_reference(v->>'meetup_location_provider',v->>'meetup_place_id')
  or (v ? 'meetup_location_provider' and jsonb_typeof(v->'meetup_location_provider') not in ('null','string'))
  or (v ? 'meetup_place_id' and jsonb_typeof(v->'meetup_place_id') not in ('null','string')) then
   raise exception 'Invalid Meeting reference.' using errcode='23514';end if;
  if (v ? 'meetup_location' and (jsonb_typeof(v->'meetup_location') is distinct from 'string' or char_length(btrim(v->>'meetup_location')) not between 1 and 120))
  or ((v ? 'meetup_location_provider' or v ? 'meetup_place_id') and not (v ? 'meetup_location'))
  or jsonb_typeof(v->'scheduled_at') is distinct from 'string' or (v->>'scheduled_at') !~ '(Z|[+-][0-9]{2}:[0-9]{2})$' then raise exception 'Invalid optional meeting location or zoned time.' using errcode='23514';end if;
  scheduled:=(v->>'scheduled_at')::timestamptz;local_time:=scheduled at time zone 'America/Toronto';
  if not isfinite(scheduled) or extract(minute from local_time)::integer%15<>0 or extract(second from local_time)<>0
  or(at_time is not null and (scheduled<at_time+interval '60 minutes' or scheduled>((at_time at time zone 'America/Toronto')+interval '30 days') at time zone 'America/Toronto')) then raise exception 'Choose a 15-minute time 60 minutes to 30 days ahead.' using errcode='23514';end if;
 else
  if jsonb_typeof(v->'delivery_fee_cents') is distinct from 'number' or v->>'delivery_method' is null or v->>'delivery_method' not in('seller_delivery','courier') then raise exception 'Delivery fee and method required.' using errcode='23514';end if;
  perform marketplace_private.normalize_delivery_area(v->'delivery_area');
  fee:=(v->>'delivery_fee_cents')::numeric;
  if fee<>trunc(fee) or fee<0 or fee>9007199254740991 or fee+amount>9007199254740991 then raise exception 'Invalid Delivery fee.' using errcode='23514';end if;
 end if;
 return true;
end;$$;

create or replace function marketplace_private.mutate_offer_revision(p_action text,p_target uuid,p_terms jsonb,p_client_action_id uuid,p_note text default null,p_compare uuid default null,p_kind text default 'create')
returns public.order_requests language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid();c public.conversations;l public.listings;r public.order_requests;prior public.order_requests;
 cmd marketplace_private.offer_commands;cid uuid;lid uuid;digest text;amount bigint;note text;new_id uuid:=gen_random_uuid();t timestamptz;basis public.order_requests;baseline jsonb;
begin
 if actor is null or not coalesce(marketplace_private.is_verified_user(),false) then raise exception 'Verified account required.' using errcode='42501';end if;
 if p_kind is null or (p_kind='create' and p_compare is not null) then raise exception 'Explicit Counter or Revise comparison required.' using errcode='23514';end if;
 if p_client_action_id is null or p_action not in('create','withdraw','deny') or p_kind not in('create','counter','revise') then raise exception 'Offer action UUID required.' using errcode='23514';end if;
 if p_action='create' then
  p_terms:=jsonb_build_object('payment_mode','uu_pay','payment_mode_version',1)||p_terms;
  p_terms:=marketplace_private.normalize_offer_terms(p_terms);
  perform marketplace_private.validate_offer_terms(p_terms);
  cid:=p_target;
 else
  select * into prior from public.order_requests where id=p_target;
  if not found or prior.protocol_version<>2 or (case when p_action='deny' then prior.recipient_user_id else prior.sender_user_id end) is distinct from actor then raise exception 'Offer participant action not permitted.' using errcode='42501';end if;
  cid:=prior.conversation_id;
 end if;
 select * into c from public.conversations where id=cid;
 if not found or c.buyer_id is null or c.seller_id is null or(actor is distinct from c.buyer_id and actor is distinct from c.seller_id) then raise exception 'Participant conversation required.' using errcode='42501';end if;
 digest:=encode(sha256(convert_to((case when p_compare is null and p_kind='create' then jsonb_build_array(p_target,p_terms,p_note) else jsonb_build_array(p_target,p_terms,p_note,p_compare,p_kind) end)::text,'UTF8')),'hex');
 perform pg_advisory_xact_lock(hashtextextended(actor::text||'offer_'||p_action||p_client_action_id::text,0));
 select * into cmd from marketplace_private.offer_commands where actor_key=actor and action=p_action and idempotency_key=p_client_action_id;
 if found then
  if cmd.input_digest<>digest then raise exception 'Action UUID reused for different input.' using errcode='23505';end if;
  select * into r from public.order_requests where id=cmd.offer_id;return r;
 end if;
 if p_action='create' and actor=c.seller_id and marketplace_private.payment_mode(p_terms)='uu_pay' then perform marketplace_private.require_seller_payout_ready(actor);end if;
 lid:=c.listing_id;
 select * into l from public.listings where id=lid for update;
 select * into c from public.conversations where id=cid for update;
 if not found or c.listing_id is distinct from lid or c.buyer_id is null or c.seller_id is null or l.id is null
 or l.seller_id is distinct from c.seller_id or c.listing_origin_id is distinct from l.id
 or(actor is distinct from c.buyer_id and actor is distinct from c.seller_id) then raise exception 'Conversation identity mismatch.' using errcode='42501';end if;
 perform marketplace_private.expire_conversation_offers(cid);
 t:=clock_timestamp();
 if p_action in('withdraw','deny') then
  select * into prior from public.order_requests where id=p_target for update;
  if prior.protocol_version<>2 or (case when p_action='deny' then prior.recipient_user_id else prior.sender_user_id end) is distinct from actor then raise exception 'Offer sender required.' using errcode='42501';end if;
  if prior.status<>'active' then raise exception 'Offer is no longer Active.' using errcode='23505';end if;
  if prior.offer_terms->>'fulfillment'='on_campus' and (prior.offer_terms->>'scheduled_at')::timestamptz<=t then raise exception 'Offer meetup time passed.' using errcode='23505';end if;
  if p_action='withdraw' and t>=prior.created_at+interval '5 minutes' then raise exception 'Withdrawal deadline passed.' using errcode='23505';end if;
  note:=btrim(coalesce(p_note,''));if char_length(note)>1000 then raise exception 'Withdrawal note too long.' using errcode='23514';end if;
  insert into marketplace_private.offer_commands(actor_key,action,idempotency_key,input_digest,offer_id) values(actor,p_action,p_client_action_id,digest,prior.id);
  if p_action='deny' then update public.order_requests set status='declined',declined_at=t,updated_at=t where id=prior.id returning * into r;
  else update public.order_requests set status='withdrawn',withdrawn_at=t,withdrawn_by=actor,withdrawal_note=note,updated_at=t where id=prior.id returning * into r;end if;
 else
  perform marketplace_private.validate_offer_terms(p_terms,t);
  if l.published_at is null or l.status<>'available' then raise exception 'Published available listing required.' using errcode='23514';end if;
  amount:=(p_terms->>'item_amount_cents')::bigint;note:=btrim(coalesce(p_terms->>'note',''));
  if amount is null or amount<0 or amount>9007199254740991 or char_length(note)>1000 then raise exception 'Invalid Offer amount/note.' using errcode='23514';end if;
  if (l.price_cents=0 and amount<>0)
    or (l.price_cents>0 and (amount<1 or amount>l.price_cents))
    or (amount=0 and (p_terms->>'fulfillment'<>'on_campus' or marketplace_private.payment_mode(p_terms)<>'external')) then
   raise exception 'Offer amount and payment terms do not match the Listing.' using errcode='23514';
  end if;
  if exists(select 1 from public.order_requests where conversation_id=cid and status='active' and protocol_version=1) then raise exception 'ACTIVE_PROPOSAL_PROTOCOL_CONFLICT' using errcode='23505';end if;
  select * into prior from public.order_requests where conversation_id=cid and status='active' and protocol_version=2 and sender_user_id=actor for update;
  if p_compare is not null then
   select * into basis from public.order_requests where id=p_compare and conversation_id=cid and protocol_version=2 for update;
   if basis.id is null or basis.status<>'active' or (p_kind='revise' and basis.sender_user_id<>actor) or (p_kind='counter' and basis.recipient_user_id<>actor) then raise exception 'Comparison Offer changed.' using errcode='23505';end if;
  elsif p_kind<>'create' then raise exception 'Comparison Offer required.' using errcode='23514';end if;
  if p_kind='revise' and basis.id is distinct from prior.id then raise exception 'Only current own Offer may be revised.' using errcode='23505';end if;
  baseline:=coalesce(basis.offer_terms, prior.offer_terms,jsonb_build_object('item_amount_cents',l.price_cents,'payment_mode',l.preferred_payment_mode,'fulfillment',case when l.preferred_fulfillment='DELIVERY' then 'delivery' else 'on_campus' end));
  if found and prior.protocol_version<>2 then raise exception 'ACTIVE_PROPOSAL_PROTOCOL_CONFLICT' using errcode='23505';end if;
  insert into marketplace_private.offer_commands(actor_key,action,idempotency_key,input_digest,offer_id,previous_offer_id,comparison_offer_id,mutation_kind,comparison_terms) values(actor,p_action,p_client_action_id,digest,new_id,prior.id,basis.id,p_kind,baseline);
  if prior.id is not null then update public.order_requests set status='superseded',replaced_at=t,replacement_request_id=new_id,updated_at=t where id=prior.id;end if;
  insert into public.order_requests(id,protocol_version,conversation_id,listing_id,listing_origin_id,buyer_id,seller_id,buyer_origin_id,seller_origin_id,
   buyer_username_snapshot,seller_username_snapshot,listing_title_snapshot,listing_description_snapshot,listing_category_snapshot,listing_subcategory_snapshot,listing_condition_snapshot,
   listing_price_cents_snapshot,listing_currency_snapshot,listing_media_snapshot,item_amount_cents,fulfillment_type,shipping_cost_mode,shipping_amount_cents,seller_note,offer_terms,listing_updated_at_at_offer,created_at,updated_at)
  values(new_id,2,c.id,l.id,c.listing_origin_id,c.buyer_id,c.seller_id,c.buyer_id,c.seller_id,
   (select display_name from public.profiles where id=c.buyer_id),(select display_name from public.profiles where id=c.seller_id),l.title,l.description,l.category,l.subcategory,l.condition,
   l.price_cents,l.currency,'[]'::jsonb,amount,'shipping','included',0,note,p_terms,l.updated_at,t,t) returning * into r;
 end if;
 return r;
end;$$;

revoke all on function marketplace_private.validate_offer_terms(jsonb,timestamptz), marketplace_private.mutate_offer_revision(text,uuid,jsonb,uuid,text,uuid,text)
from public,anon,authenticated,service_role;

commit;
