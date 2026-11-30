-- External Meetup handoff: Cash / Interac use the existing encrypted
-- QR/code credential, but never enter UU Pay protection or payout flows.
-- This is forward-only and deliberately leaves delivery and Stripe paths alone.
begin;

create or replace function marketplace_private.external_meetup_handoff_eligible(
  o public.orders
) returns boolean
language sql stable security definer set search_path='' as $$
  select o.order_protocol_version = 2
    and o.lifecycle_status = 'open'
    and o.holds_listing
    and o.terms_snapshot->'terms'->>'fulfillment' = 'on_campus'
    and marketplace_private.payment_mode(o.terms_snapshot->'terms') = 'external'
    and marketplace_private.order_agreement_ready(o.id)
    and marketplace_private.order_progression_allowed(o)
    and not exists (
      select 1
      from marketplace_private.external_exchanges e
      where e.order_id = o.id and e.disputed_at is not null
    );
$$;

create or replace function marketplace_private.ensure_external_meetup_handoff(
  o public.orders
) returns void
language plpgsql security definer set search_path='' as $$
declare
  key bytea;
  authorization_id uuid := gen_random_uuid();
  qr text;
  code text;
  entropy bigint;
  created timestamptz;
begin
  if not marketplace_private.external_meetup_handoff_eligible(o) then
    return;
  end if;

  select secret into key from marketplace_private.handoff_key where singleton;
  if key is null then
    raise exception 'Handoff credential key unavailable.' using errcode='23514';
  end if;
  qr := encode(extensions.gen_random_bytes(32),'hex');
  loop
    entropy := ('x'||encode(extensions.gen_random_bytes(4),'hex'))::bit(32)::bigint;
    exit when entropy < 4294000000;
  end loop;
  code := lpad((entropy % 1000000)::text,6,'0');
  created := clock_timestamp();
  insert into marketplace_private.handoff_authorizations(
    order_id,id,encrypted_credentials,qr_digest,code_digest,created_at
  ) values (
    o.id,authorization_id,
    extensions.pgp_sym_encrypt(
      jsonb_build_object('qrToken',qr,'code',code)::text,
      encode(key,'hex'),'cipher-algo=aes256,compress-algo=0'
    ),
    extensions.hmac(convert_to(authorization_id::text||':qr:'||qr,'UTF8'),key,'sha256'),
    extensions.hmac(convert_to(authorization_id::text||':code:'||code,'UTF8'),key,'sha256'),
    created
  ) on conflict (order_id) do nothing;
  if found then
    perform marketplace_private.emit_order_domain_event(o,'handoff_ready',created);
  end if;
end;
$$;

-- Observe, rather than replace, the frozen-agreement RPC.  This trigger runs
-- in that RPC's existing transaction and only creates an authorization after
-- both immutable agreement attestations exist.
create or replace function marketplace_private.seed_external_meetup_handoff_after_agreement()
returns trigger language plpgsql security definer set search_path='' as $$
declare o public.orders;
begin
  if new.buyer_confirmed_at is null or new.seller_confirmed_at is null then
    return new;
  end if;
  select * into o from public.orders where id=new.order_id;
  if o.id is not null then
    perform marketplace_private.ensure_external_meetup_handoff(o);
  end if;
  return new;
end;
$$;

drop trigger if exists order_agreement_seed_external_meetup_handoff
  on marketplace_private.order_agreements;
create trigger order_agreement_seed_external_meetup_handoff
after insert or update of buyer_confirmed_at, seller_confirmed_at
on marketplace_private.order_agreements
for each row execute function marketplace_private.seed_external_meetup_handoff_after_agreement();

create or replace function marketplace_private.handoff_authorization_eligible(
  o public.orders
) returns boolean
language sql stable security definer set search_path='' as $$
  select marketplace_private.external_meetup_handoff_eligible(o)
    or (
      o.order_protocol_version = 2
      and o.lifecycle_status = 'open'
      and o.holds_listing
      and o.payment_status = 'paid'
      and (o.terms_snapshot->'terms'->>'fulfillment' = 'on_campus'
        or o.terms_snapshot->'terms'->>'delivery_method' = 'seller_delivery')
      and marketplace_private.order_progression_allowed(o)
    );
$$;

create or replace function public.marketplace_handoff_credential(p_order_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o public.orders; a marketplace_private.handoff_authorizations; key bytea;
begin
  if auth.uid() is null or not coalesce(marketplace_private.is_verified_user(),false) then
    raise exception 'Verified Buyer required.' using errcode='42501';
  end if;
  select * into o from public.orders where id=p_order_id;
  if o.id is null or o.buyer_id is distinct from auth.uid() then
    raise exception 'Buyer credential only.' using errcode='42501';
  end if;
  -- Existing fully-agreed Orders predate this trigger.  Initialize only the
  -- current Buyer's eligible Order, under the same Listing -> Order lock order
  -- used by the verifier; this never scans or backfills unrelated Orders.
  perform 1 from public.listings where id=o.listing_id for update;
  select * into o from public.orders where id=p_order_id for update;
  perform marketplace_private.ensure_external_meetup_handoff(o);
  select * into a from marketplace_private.handoff_authorizations where order_id=o.id;
  if a.order_id is null or a.redeemed_at is not null
     or not marketplace_private.handoff_authorization_eligible(o) then
    return jsonb_build_object('available',false);
  end if;
  if o.terms_snapshot->'terms'->>'delivery_method'='seller_delivery'
     and not marketplace_private.external_meetup_handoff_eligible(o)
     and not exists(select 1 from marketplace_private.seller_delivery_starts where order_id=o.id) then
    return jsonb_build_object('available',false);
  end if;
  select secret into key from marketplace_private.handoff_key where singleton;
  return extensions.pgp_sym_decrypt(a.encrypted_credentials,encode(key,'hex'))::jsonb
    || jsonb_build_object('available',true);
end;
$$;

create or replace function public.marketplace_generate_handoff_qr(
  p_order_id uuid,p_client_action_id uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare o public.orders; a marketplace_private.handoff_authorizations; k bytea; v jsonb;
  qr text; t timestamptz; cmd marketplace_private.handoff_qr_commands;
begin
  if auth.uid() is null or not coalesce(marketplace_private.is_verified_user(),false) then
    raise exception 'Verified Buyer required.' using errcode='42501';
  end if;
  if p_client_action_id is null then raise exception 'Command required.' using errcode='23514'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||'handoff_qr'||p_client_action_id::text,0));
  select * into o from public.orders where id=p_order_id;
  if o.id is null or o.buyer_id is distinct from auth.uid() or o.order_protocol_version<>2 then
    raise exception 'Buyer credential only.' using errcode='42501';
  end if;
  perform 1 from public.listings where id=o.listing_id for update;
  select * into o from public.orders where id=p_order_id for update;
  perform marketplace_private.ensure_external_meetup_handoff(o);
  perform marketplace_private.assert_order_progression(o);
  if not marketplace_private.handoff_authorization_eligible(o) then
    raise exception 'Handoff authorization unavailable.' using errcode='23514';
  end if;
  if o.terms_snapshot->'terms'->>'delivery_method'='seller_delivery'
     and not marketplace_private.external_meetup_handoff_eligible(o)
     and not exists(select 1 from marketplace_private.seller_delivery_starts where order_id=o.id) then
    raise exception 'Start Seller Delivery before handoff.' using errcode='23505';
  end if;
  select * into a from marketplace_private.handoff_authorizations where order_id=o.id for update;
  if a.order_id is null or a.redeemed_at is not null then
    raise exception 'Open handoff authorization required.' using errcode='23505';
  end if;
  select * into cmd from marketplace_private.handoff_qr_commands
    where buyer_id=auth.uid() and command=p_client_action_id;
  if found and (cmd.order_id<>o.id or a.qr_issue_command is distinct from p_client_action_id) then
    raise exception 'Command reused.' using errcode='23505';
  end if;
  select secret into k from marketplace_private.handoff_key where singleton;
  v:=extensions.pgp_sym_decrypt(a.encrypted_credentials,encode(k,'hex'))::jsonb;
  if cmd.command is null then
    qr:=encode(extensions.gen_random_bytes(32),'hex'); t:=clock_timestamp();
    v:=jsonb_set(v,'{qrToken}',to_jsonb(qr));
    update marketplace_private.handoff_authorizations set
      encrypted_credentials=extensions.pgp_sym_encrypt(v::text,encode(k,'hex'),'cipher-algo=aes256,compress-algo=0'),
      qr_digest=extensions.hmac(convert_to(a.id::text||':qr:'||qr,'UTF8'),k,'sha256'),
      qr_issued_at=t,qr_expires_at=t+interval '60 seconds',qr_issue_command=p_client_action_id
      where order_id=o.id returning * into a;
    insert into marketplace_private.handoff_qr_commands values(auth.uid(),p_client_action_id,o.id);
  end if;
  return jsonb_build_object('available',true,'qrToken',v->>'qrToken','expiresAt',a.qr_expires_at,'serverTime',clock_timestamp());
end;
$$;

create or replace function public.marketplace_verify_handoff(
  p_order_id uuid,p_channel text,p_credential text,p_client_action_id uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare o public.orders; a marketplace_private.handoff_authorizations; key bytea;
  digest bytea; t timestamptz; fails integer; external_meetup boolean; interac boolean;
begin
  if auth.uid() is null or not coalesce(marketplace_private.is_verified_user(),false) then
    raise exception 'Verified Seller required.' using errcode='42501';
  end if;
  if p_client_action_id is null or p_channel is null or p_channel not in('qr','code') or p_credential is null
     or (p_channel='code' and p_credential !~ '^[0-9]{6}$')
     or (p_channel='qr' and p_credential !~ '^[0-9a-f]{64}$') then
    raise exception 'Valid verification channel and command required.' using errcode='23514';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||'handoff'||p_client_action_id::text,0));
  select * into o from public.orders where id=p_order_id;
  if o.id is null or o.seller_id is distinct from auth.uid() then
    raise exception 'Actual Seller required.' using errcode='42501';
  end if;
  if exists(select 1 from marketplace_private.handoff_authorizations where verified_by=auth.uid()
       and verification_command=p_client_action_id and order_id<>o.id) then
    raise exception 'Command reused.' using errcode='23505';
  end if;
  perform 1 from public.listings where id=o.listing_id for update;
  select * into o from public.orders where id=p_order_id for update;
  select * into a from marketplace_private.handoff_authorizations where order_id=o.id for update;
  if a.order_id is null then raise exception 'Open handoff authorization required.' using errcode='23505'; end if;
  select secret into key from marketplace_private.handoff_key where singleton;
  digest:=extensions.hmac(convert_to(a.id::text||':'||p_channel||':'||p_credential,'UTF8'),key,'sha256');
  if a.redeemed_at is not null then
    if a.verified_by=auth.uid() and a.verification_command=p_client_action_id
       and digest=(case when p_channel='qr' then a.qr_digest else a.code_digest end) then
      return jsonb_build_object('verified',true,'confirmedAt',a.redeemed_at);
    end if;
    return jsonb_build_object('verified',false,'errorCode','handoff_already_redeemed');
  end if;
  perform marketplace_private.assert_order_progression(o);
  external_meetup := marketplace_private.external_meetup_handoff_eligible(o);
  if not marketplace_private.handoff_authorization_eligible(o) then
    raise exception 'Handoff authorization unavailable.' using errcode='23514';
  end if;
  interac := o.terms_snapshot->'terms'->>'payment_mode'='interac_etransfer'
    or o.terms_snapshot->'terms'->>'payment_method'='interac_etransfer';
  if external_meetup and interac and not exists(
    select 1 from marketplace_private.interac_payment_confirmations p
    where p.order_id=o.id and p.buyer_reported_at is not null and p.seller_received_at is not null
  ) then
    raise exception 'Seller receipt confirmation required before Interac handoff.' using errcode='23514';
  end if;
  if o.terms_snapshot->'terms'->>'delivery_method'='seller_delivery'
     and not external_meetup
     and not exists(select 1 from marketplace_private.seller_delivery_starts where order_id=o.id) then
    raise exception 'Start Seller Delivery before handoff.' using errcode='23505';
  end if;
  t:=clock_timestamp();
  if p_channel='code' and a.numeric_locked_until>t then
    return jsonb_build_object('verified',false,'errorCode','numeric_temporarily_locked','retryAt',a.numeric_locked_until);
  end if;
  if digest is distinct from (case when p_channel='qr' then a.qr_digest else a.code_digest end) then
    if p_channel='code' then
      fails:=case when a.numeric_window_started_at is null or a.numeric_window_started_at<=t-interval '10 minutes'
        then 1 else a.numeric_failures+1 end;
      update marketplace_private.handoff_authorizations set numeric_failures=fails,
        numeric_window_started_at=case when fails=1 then t else numeric_window_started_at end,
        numeric_locked_until=case when fails>=5 then t+interval '15 minutes' else null end
        where order_id=o.id;
    end if;
    return jsonb_build_object('verified',false,'errorCode','invalid_handoff_credential');
  end if;
  if p_channel='qr' and (a.qr_expires_at is null or a.qr_expires_at<=t) then
    return jsonb_build_object('verified',false,'errorCode','qr_expired');
  end if;
  update marketplace_private.handoff_authorizations set redeemed_at=t,verified_by=auth.uid(),verification_command=p_client_action_id,
    numeric_failures=0,numeric_window_started_at=null,numeric_locked_until=null where order_id=o.id;
  perform marketplace_private.emit_order_domain_event(o,'handoff_confirmed',t,auth.uid());
  if external_meetup then
    update public.orders set lifecycle_status='completed',holds_listing=false,fulfillment_status='fulfilled',
      reservation_ended_at=t,updated_at=t where id=o.id and lifecycle_status='open';
    update public.listings set status='sold',reserved_order_id=null where id=o.listing_id and reserved_order_id=o.id;
    perform marketplace_private.emit_order_domain_event(o,'external_exchange_completed',t,auth.uid());
    perform marketplace_private.emit_order_domain_event(o,'order_completed',t,auth.uid());
  else
    perform marketplace_private.begin_order_protection(o,'handoff',t);
  end if;
  return jsonb_build_object('verified',true,'confirmedAt',t);
end;
$$;

-- The existing orders_immutable trigger delegates to protect_order(), whose
-- External completion branch only recognizes the legacy two-attestation fact.
-- QR/code redemption is a different server-authoritative fact, not a forged
-- Buyer/Seller attestation. This predicate is deliberately exact enough to
-- skip protect_order() only for the atomic Seller redemption transition.
create or replace function marketplace_private.external_meetup_handoff_completion_authorized(
  old_order public.orders,
  new_order public.orders
) returns boolean
language sql stable security definer set search_path='' as $$
  select old_order.order_protocol_version=2
    and old_order.lifecycle_status='open'
    and old_order.holds_listing
    and new_order.lifecycle_status='completed'
    and not new_order.holds_listing
    and new_order.fulfillment_status='fulfilled'
    and new_order.reservation_ended_at is not null
    and new_order.payment_status is not distinct from old_order.payment_status
    and new_order.payment_paid_at is not distinct from old_order.payment_paid_at
    and new_order.payout_status is not distinct from old_order.payout_status
    and new_order.payout_status = 'not_eligible'
    and new_order.terms_snapshot is not distinct from old_order.terms_snapshot
    and (to_jsonb(new_order)-array[
      'lifecycle_status','holds_listing','fulfillment_status',
      'reservation_ended_at','updated_at'
    ]) is not distinct from (to_jsonb(old_order)-array[
      'lifecycle_status','holds_listing','fulfillment_status',
      'reservation_ended_at','updated_at'
    ])
    and marketplace_private.external_meetup_handoff_eligible(old_order)
    and auth.uid() is not distinct from old_order.seller_id
    and exists (
      select 1
      from marketplace_private.handoff_authorizations a
      where a.order_id=old_order.id
        and a.redeemed_at=new_order.reservation_ended_at
        and a.verified_by=old_order.seller_id
        and a.verification_command is not null
    );
$$;

-- Do not rewrite the legacy mutual-attestation RPC. Protect the state
-- transition itself: every External On-campus completion must carry the
-- Seller-redeemed authorization defined above.
create or replace function marketplace_private.guard_external_meetup_completion()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.lifecycle_status='completed'
     and old.lifecycle_status is distinct from 'completed'
     and old.order_protocol_version=2
     and old.terms_snapshot->'terms'->>'fulfillment'='on_campus'
           and marketplace_private.payment_mode(old.terms_snapshot->'terms') = 'external'
      and not marketplace_private.external_meetup_handoff_completion_authorized(old,new) then
    raise exception 'Seller handoff verification is required to complete this external meetup.'
      using errcode='23514';
  end if;
  return new;
end;
$$;

do $migration$
begin
  if not exists (
    select 1
    from pg_catalog.pg_trigger t
    join pg_catalog.pg_class c on c.oid=t.tgrelid
    join pg_catalog.pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname='orders'
      and t.tgname='orders_immutable' and not t.tgisinternal
  ) then
    raise exception 'orders_immutable baseline trigger is required.';
  end if;
end;
$migration$;

-- Preserve the existing guard for every INSERT, DELETE, and non-QR External
-- UPDATE. The sole skipped path is independently guarded above and requires
-- the same Seller redemption timestamp used as reservation_ended_at.
drop trigger orders_immutable on public.orders;
create trigger orders_immutable_insert
before insert on public.orders
for each row execute function marketplace_private.protect_order();
create trigger orders_immutable_delete
before delete on public.orders
for each row execute function marketplace_private.protect_order();
create trigger orders_immutable_update
before update on public.orders
for each row
when (not marketplace_private.external_meetup_handoff_completion_authorized(old,new))
execute function marketplace_private.protect_order();

drop trigger if exists orders_guard_external_meetup_completion on public.orders;
create trigger orders_guard_external_meetup_completion
before update of lifecycle_status on public.orders
for each row execute function marketplace_private.guard_external_meetup_completion();

revoke all on function marketplace_private.external_meetup_handoff_eligible(public.orders),
  marketplace_private.ensure_external_meetup_handoff(public.orders),
  marketplace_private.handoff_authorization_eligible(public.orders),
  marketplace_private.seed_external_meetup_handoff_after_agreement(),
  marketplace_private.external_meetup_handoff_completion_authorized(public.orders,public.orders),
  marketplace_private.guard_external_meetup_completion()
  from public,anon,authenticated,service_role;
revoke all on function public.marketplace_handoff_credential(uuid),
  public.marketplace_generate_handoff_qr(uuid,uuid),
  public.marketplace_verify_handoff(uuid,text,text,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.marketplace_handoff_credential(uuid),
  public.marketplace_generate_handoff_qr(uuid,uuid),
  public.marketplace_verify_handoff(uuid,text,text,uuid)
  to authenticated;

commit;
