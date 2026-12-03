-- Shared Offer Agreement. Local migration candidate; do not deploy without isolated regression.
-- Preserve existing function bodies and ACLs; refuse any unreviewed remote baseline.
begin;
do $$
declare item record; actual text;
begin
 for item in select * from (values
 ('marketplace_private.mutate_offer_revision(text,uuid,jsonb,uuid,text,uuid,text)','0b9a486e143d58ee3043c8d38c49013f'),
 ('public.marketplace_accept_offer(uuid,uuid,uuid)','ed25562fbc17bb68e728b0edf36156f4'),
 ('public.marketplace_offer_accept_preflight(uuid,uuid)','b7eccb6e06395834d9107fcfe5745810'),
 ('marketplace_private.protect_order()','2846b2267e9ff9506143dbc11672de4e'),
 ('marketplace_private.protect_order_request()','82f60ead4f8f25e2566392ff315d44e6'),
 ('public.marketplace_offer_history(uuid)','dc3329cc257cd0f1a01ddcdc3729f676'),
 ('marketplace_private.offer_changed_fields(jsonb,jsonb)','8344269bfbdd2a588a6187a445f62b40'),
 ('marketplace_private.project_agreement_notification()','ddf4f71973bcb672258537ec0b73c91b')
 ) v(signature,expected) loop
  select md5(pg_get_functiondef(to_regprocedure(item.signature))) into actual;
  if actual is distinct from item.expected then raise exception 'Shared Agreement baseline mismatch: %',item.signature;end if;
 end loop;
end $$;
create table marketplace_private.offer_agreement_confirmations (
 offer_id uuid primary key references public.order_requests(id),
 terms_digest bytea not null check(octet_length(terms_digest)=32),
 buyer_confirmed_at timestamptz,
 seller_confirmed_at timestamptz,
 invalidated_at timestamptz
);
alter table marketplace_private.offer_agreement_confirmations enable row level security;
revoke all on marketplace_private.offer_agreement_confirmations from public,anon,authenticated,service_role;
create function marketplace_private.offer_agreement_block(r public.order_requests) returns text language plpgsql security definer set search_path='' as $$
declare reason text;
begin
 reason:=marketplace_private.offer_accept_eligibility(r);
 if reason is not null then return reason; end if;
 if exists(select 1 from public.order_requests x where x.conversation_id=r.conversation_id and x.protocol_version=2 and x.status='active' and (x.created_at,x.id)>(r.created_at,r.id)) then return 'offer_replaced';end if;
 if marketplace_private.payment_mode(r.offer_terms)='external' and coalesce(r.offer_terms->>'payment_method','') not in ('in_person','interac_etransfer') then return 'payment_method_unspecified';end if;
 return null;
end $$;
create function marketplace_private.offer_financial_ready(r public.order_requests,p_role text) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if marketplace_private.payment_mode(r.offer_terms)='external' then
  if r.offer_terms->>'payment_method'='in_person' then return true;end if;
  if r.offer_terms->>'payment_method'='interac_etransfer' then return p_role='buyer' or exists(select 1 from marketplace_private.interac_receiving_emails e where e.owner_id=r.seller_id and e.verified_at is not null);end if;
  return false;
 end if;
 return exists(select 1 from marketplace_private.financial_capabilities f join marketplace_private.stripe_bindings b on b.user_id=f.user_id and b.kind=f.capability and b.owner_ref=f.provider_owner_ref and coalesce(b.instrument_ref,b.owner_ref)=f.provider_instrument_ref and b.status=f.status and b.mode='test' and b.superseded_at is null where f.provider_key='stripe_test' and ((p_role='buyer' and f.user_id=r.buyer_id and f.capability='payment_method' and f.status='set') or (p_role='seller' and f.user_id=r.seller_id and f.capability='payout_account' and f.status='ready')));
end $$;
create function marketplace_private.offer_financial_lock(r public.order_requests) returns void language plpgsql security definer set search_path='' as $$
begin
 if marketplace_private.payment_mode(r.offer_terms)='uu_pay' then
  perform marketplace_private.lock_financial_capability(r.seller_id,'payout_account');
  perform marketplace_private.lock_financial_capability(r.buyer_id,'payment_method');
 elsif r.offer_terms->>'payment_method'='interac_etransfer' then
  perform 1 from marketplace_private.interac_receiving_emails where owner_id=r.seller_id for share;
 end if;
end $$;
create function marketplace_private.offer_mutual_confirmed(r public.order_requests) returns boolean language sql security definer set search_path='' as $$
 select exists(select 1 from marketplace_private.offer_agreement_confirmations a where a.offer_id=r.id and a.invalidated_at is null and a.terms_digest=sha256(convert_to(r.offer_terms::text,'UTF8')) and a.buyer_confirmed_at is not null and a.seller_confirmed_at is not null);
$$;
create function marketplace_private.offer_agreement_projection(r public.order_requests) returns jsonb language plpgsql security definer set search_path='' as $$
declare a marketplace_private.offer_agreement_confirmations;
begin
 select * into a from marketplace_private.offer_agreement_confirmations where offer_id=r.id and invalidated_at is null and terms_digest=sha256(convert_to(r.offer_terms::text,'UTF8'));
 return jsonb_build_object('buyerConfirmedAt',a.buyer_confirmed_at,'sellerConfirmedAt',a.seller_confirmed_at,'buyerReady',marketplace_private.offer_financial_ready(r,'buyer'),'sellerReady',marketplace_private.offer_financial_ready(r,'seller'),'blockReason',marketplace_private.offer_agreement_block(r));
end $$;
create function marketplace_private.invalidate_prior_offer_agreements() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.protocol_version=2 then
  update marketplace_private.offer_agreement_confirmations a set invalidated_at=clock_timestamp() from public.order_requests r where r.id=a.offer_id and r.conversation_id=new.conversation_id and r.id<>new.id and r.status<>'accepted' and a.invalidated_at is null;
 end if;
 return new;
end $$;
create trigger offer_agreement_new_revision after insert on public.order_requests for each row execute function marketplace_private.invalidate_prior_offer_agreements();
create function public.marketplace_confirm_offer_agreement(p_offer_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid();r public.order_requests; l public.listings; a marketplace_private.offer_agreement_confirmations; oid uuid; reason text; digest bytea; t timestamptz; role_name text;
begin
 if actor is null or not coalesce(marketplace_private.is_verified_user(),false) then raise exception 'Verified account required.' using errcode='42501';end if;
 select * into r from public.order_requests where id=p_offer_id;
 if r.id is null or r.protocol_version<>2 or (actor is distinct from r.buyer_id and actor is distinct from r.seller_id) then raise exception 'Offer participant required.' using errcode='42501';end if;
 perform marketplace_private.offer_financial_lock(r);
 select * into l from public.listings where id=r.listing_id for update;
 select * into r from public.order_requests where id=p_offer_id for update;
 if r.id is null or (actor is distinct from r.buyer_id and actor is distinct from r.seller_id) then raise exception 'Offer participant required.' using errcode='42501';end if;
 select id into oid from public.orders where request_id=r.id and order_protocol_version=2;
 if oid is not null then return jsonb_build_object('orderId',oid);end if;
 reason:=marketplace_private.offer_agreement_block(r);
 if reason is not null then raise exception '%',reason using errcode='23505';end if;
 role_name:=case when actor=r.buyer_id then 'buyer' else 'seller' end;
 if not marketplace_private.offer_financial_ready(r,role_name) then raise exception 'agreement_setup_required' using errcode='23505';end if;
 digest:=sha256(convert_to(r.offer_terms::text,'UTF8')); t:=clock_timestamp();
 insert into marketplace_private.offer_agreement_confirmations(offer_id,terms_digest) values(r.id,digest) on conflict(offer_id) do nothing;
 select * into a from marketplace_private.offer_agreement_confirmations where offer_id=r.id for update;
 if a.invalidated_at is not null or a.terms_digest is distinct from digest then
  update marketplace_private.offer_agreement_confirmations set invalidated_at=null,terms_digest=digest,buyer_confirmed_at=null,seller_confirmed_at=null where offer_id=r.id;
 end if;
 if role_name='buyer' then update marketplace_private.offer_agreement_confirmations set buyer_confirmed_at=coalesce(buyer_confirmed_at,t) where offer_id=r.id;
 else update marketplace_private.offer_agreement_confirmations set seller_confirmed_at=coalesce(seller_confirmed_at,t) where offer_id=r.id;end if;
 perform marketplace_private.notify_order_history(r.conversation_id);
 return jsonb_build_object('readyToFinalize',marketplace_private.offer_mutual_confirmed(r) and marketplace_private.offer_financial_ready(r,'buyer') and marketplace_private.offer_financial_ready(r,'seller'));
end $$;
revoke all on function public.marketplace_confirm_offer_agreement(uuid) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_confirm_offer_agreement(uuid) to authenticated;
revoke all on function marketplace_private.offer_agreement_block(public.order_requests),marketplace_private.offer_financial_ready(public.order_requests,text),marketplace_private.offer_financial_lock(public.order_requests),marketplace_private.offer_mutual_confirmed(public.order_requests),marketplace_private.offer_agreement_projection(public.order_requests),marketplace_private.invalidate_prior_offer_agreements() from public,anon,authenticated,service_role;
-- Exact reviewed function edits, no ACL or trigger replacement. Every anchor must be unique.
create function pg_temp.uu_replace(p_sig text,p_old text,p_new text) returns void language plpgsql as $$
declare d text;n int;
begin
 d:=replace(pg_get_functiondef(to_regprocedure(p_sig)),chr(13),'');
 n:=(length(d)-length(replace(d,p_old,'')))/length(p_old);
 if n<>1 then raise exception 'Shared Agreement anchor mismatch: % (% occurrences)',p_sig,n;end if;
 execute replace(d,p_old,p_new);
end $$;
select pg_temp.uu_replace('marketplace_private.mutate_offer_revision(text,uuid,jsonb,uuid,text,uuid,text)',
 $a$if p_action='create' and actor=c.seller_id and marketplace_private.payment_mode(p_terms)='uu_pay' then perform marketplace_private.require_seller_payout_ready(actor);end if;$a$,'');
select pg_temp.uu_replace('public.marketplace_accept_offer(uuid,uuid,uuid)',
 $a$r.recipient_user_id is distinct from actor or r.sender_user_id=actor
 then raise$a$,$a$(actor is distinct from r.buyer_id and actor is distinct from r.seller_id)
 then raise$a$);
select pg_temp.uu_replace('public.marketplace_accept_offer(uuid,uuid,uuid)',
 $a$if marketplace_private.payment_mode(r.offer_terms)='uu_pay' then perform marketplace_private.require_seller_payout_ready(r.seller_id);end if;$a$,
 $a$perform marketplace_private.offer_financial_lock(r);$a$);
select pg_temp.uu_replace('public.marketplace_accept_offer(uuid,uuid,uuid)',
 $a$r.recipient_user_id is distinct from actor or r.sender_user_id=actor or c.buyer_id$a$,$a$(actor is distinct from r.buyer_id and actor is distinct from r.seller_id) or c.buyer_id$a$);
select pg_temp.uu_replace('public.marketplace_accept_offer(uuid,uuid,uuid)',
 $a$reason:=marketplace_private.offer_accept_eligibility(r);$a$,
 $a$select * into o from public.orders where request_id=r.id and order_protocol_version=2;
 if o.id is not null then
  insert into marketplace_private.offer_accept_commands(actor_key,idempotency_key,offer_id,order_id) values(actor,p_client_action_id,r.id,o.id);
  return o;
 end if;
 reason:=marketplace_private.offer_agreement_block(r);
 if not marketplace_private.offer_mutual_confirmed(r) or not marketplace_private.offer_financial_ready(r,'buyer') or not marketplace_private.offer_financial_ready(r,'seller') then raise exception 'agreement_incomplete' using errcode='23505';end if;$a$);
select pg_temp.uu_replace('public.marketplace_accept_offer(uuid,uuid,uuid)',
 $a$b.actor_id=actor and b.listing_id=l.id$a$,$a$exists(select 1 from marketplace_private.order_media_commands mc where mc.batch_id=b.id and mc.actor_id=actor and mc.command_id=p_client_action_id) and b.listing_id=l.id$a$);
select pg_temp.uu_replace('public.marketplace_accept_offer(uuid,uuid,uuid)',
 $a$return o;
end;$a$,
 $a$update marketplace_private.order_agreements a set buyer_confirmed_at=p.buyer_confirmed_at,seller_confirmed_at=p.seller_confirmed_at from marketplace_private.offer_agreement_confirmations p where a.order_id=oid and p.offer_id=r.id;
 if not found then raise exception 'Agreement evidence required.' using errcode='23514';end if;
 return o;
end;$a$);
select pg_temp.uu_replace('public.marketplace_offer_accept_preflight(uuid,uuid)',
 $a$r.recipient_user_id is distinct from actor or r.sender_user_id=actor$a$,$a$(actor is distinct from r.buyer_id and actor is distinct from r.seller_id)$a$);
select pg_temp.uu_replace('public.marketplace_offer_accept_preflight(uuid,uuid)',
 $a$reason:=marketplace_private.offer_accept_eligibility(r);$a$,
 $a$if exists(select 1 from public.orders o where o.request_id=r.id and o.order_protocol_version=2) then return jsonb_build_object('orderId',(select o.id from public.orders o where o.request_id=r.id and o.order_protocol_version=2));end if;
 reason:=marketplace_private.offer_agreement_block(r);
 if not marketplace_private.offer_mutual_confirmed(r) or not marketplace_private.offer_financial_ready(r,'buyer') or not marketplace_private.offer_financial_ready(r,'seller') then return jsonb_build_object('errorCode','agreement_incomplete');end if;$a$);
select pg_temp.uu_replace('public.marketplace_offer_accept_preflight(uuid,uuid)',
 $a$if marketplace_private.payment_mode(r.offer_terms)='uu_pay' then perform marketplace_private.require_seller_payout_ready(r.seller_id);end if;$a$,'');
select pg_temp.uu_replace('marketplace_private.protect_order()',
 $a$r.protocol_version<>2 or r.status<>'active' or r.recipient_user_id is distinct from auth.uid()$a$,
 $a$r.protocol_version<>2 or r.status<>'active' or (auth.uid() is distinct from r.buyer_id and auth.uid() is distinct from r.seller_id) or not marketplace_private.offer_mutual_confirmed(r)$a$);
select pg_temp.uu_replace('marketplace_private.protect_order_request()',
 $a$new.status='accepted' and auth.uid()=old.recipient_user_id and exists($a$,
 $a$new.status='accepted' and (auth.uid()=old.buyer_id or auth.uid()=old.seller_id) and marketplace_private.offer_mutual_confirmed(old) and exists($a$);
select pg_temp.uu_replace('public.marketplace_offer_history(uuid)',
 $a$'linked_order_id',(select id from public.orders$a$,$a$'shared_agreement',case when r.status='active' then marketplace_private.offer_agreement_projection(r) else null end,
 'linked_order_id',(select id from public.orders$a$);
select pg_temp.uu_replace('public.marketplace_offer_history(uuid)',
 $a$'accept_block_reason',marketplace_private.offer_accept_eligibility(r)$a$,$a$'accept_block_reason',marketplace_private.offer_agreement_block(r)$a$);
select pg_temp.uu_replace('public.marketplace_offer_history(uuid)',
 $a$'terms',o.terms_snapshot->'terms','buyer_id'$a$,$a$'buyer_confirmed_at',(select a.buyer_confirmed_at from marketplace_private.order_agreements a where a.order_id=o.id and a.terms_digest=sha256(convert_to(o.terms_snapshot::text,'UTF8'))),
 'seller_confirmed_at',(select a.seller_confirmed_at from marketplace_private.order_agreements a where a.order_id=o.id and a.terms_digest=sha256(convert_to(o.terms_snapshot::text,'UTF8'))),
 'terms',o.terms_snapshot->'terms','buyer_id'$a$);
select pg_temp.uu_replace('marketplace_private.project_agreement_notification()',
 $a$if tg_op='INSERT' then kind:='agreement_confirmation_required';$a$,
 $a$if tg_op='INSERT' and exists(select 1 from marketplace_private.offer_agreement_confirmations a where a.offer_id=o.request_id and a.invalidated_at is null and a.buyer_confirmed_at is not null and a.seller_confirmed_at is not null) then return new;end if;
 if tg_op='INSERT' then kind:='agreement_confirmation_required';$a$);
select pg_temp.uu_replace('marketplace_private.offer_changed_fields(jsonb,jsonb)',
 $a$(9,'Payment method',coalesce(current_terms->>'payment_mode','uu_pay') is distinct from coalesce(baseline->>'payment_mode','uu_pay')),$a$,
 $a$(9,'Payment method',(case when coalesce(current_terms->>'payment_mode','uu_pay')='uu_pay' then 'uu_pay' else coalesce(current_terms->>'payment_method','external_unspecified') end) is distinct from (case when coalesce(baseline->>'payment_mode','uu_pay')='uu_pay' then 'uu_pay' else coalesce(baseline->>'payment_method','external_unspecified') end)),
 (10,'Location details',coalesce(current_terms->>'meeting_location_detail','') is distinct from coalesce(baseline->>'meeting_location_detail','')),$a$);
drop function pg_temp.uu_replace(text,text,text);
commit;
