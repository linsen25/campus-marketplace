-- Device-scoped Web Push. No historical notifications are enqueued.
-- This migration installs no scheduler, sends nothing and changes no email/transaction authority.
begin;
-- The hosted baseline uses service-role JWT authority. Do not silently install over changed worker authority.
do $$begin
 if not exists(select 1 from pg_proc p where p.oid=to_regprocedure('marketplace_private.require_notification_worker()') and md5(replace(p.prosrc,chr(13),''))='a64b309da96b2ffedfb4a43b661e7466') then
  raise exception 'Notification worker baseline changed. Review before deploying.';
 end if;
 if not exists(select 1 from pg_trigger where tgrelid='public.notifications'::regclass and tgname='notification_delivery_projector' and tgenabled='O' and not tgisinternal) then
  raise exception 'Notification projector baseline changed. Review before deploying.';
 end if;
end;$$;
create table marketplace_private.web_push_devices (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 session_id uuid not null references auth.sessions(id) on delete cascade,
 endpoint text not null unique check(octet_length(endpoint) between 1 and 2048),
 p256dh text not null check(p256dh ~ '^B[A-Za-z0-9_-]{86}$'),
 auth_key text not null check(auth_key ~ '^[A-Za-z0-9_-]{22}$'),
 created_at timestamptz not null default clock_timestamp()
);
create index web_push_devices_user on marketplace_private.web_push_devices(user_id);
create index web_push_devices_session on marketplace_private.web_push_devices(session_id);
create table marketplace_private.web_push_deliveries (
 id uuid primary key default gen_random_uuid(),
 device_id uuid not null references marketplace_private.web_push_devices(id) on delete cascade,
 notification_id uuid not null references public.notifications(id) on delete cascade,
 state text not null default 'queued' check(state in ('queued','claimed','sent','failed')),
 attempts integer not null default 0 check(attempts between 0 and 5),
 lease uuid, lease_until timestamptz,
 available_at timestamptz not null default clock_timestamp(),
 expires_at timestamptz not null default (clock_timestamp()+interval '24 hours'),
 unique(device_id,notification_id),
 check((state='claimed')=(lease is not null and lease_until is not null))
);
create index web_push_deliveries_claim on marketplace_private.web_push_deliveries(state,available_at,lease_until);
create index web_push_deliveries_notice on marketplace_private.web_push_deliveries(notification_id);
create index web_push_deliveries_expiry on marketplace_private.web_push_deliveries(expires_at);
alter table marketplace_private.web_push_devices enable row level security;
alter table marketplace_private.web_push_deliveries enable row level security;
revoke all on marketplace_private.web_push_devices,marketplace_private.web_push_deliveries from public,anon,authenticated,service_role;

create function marketplace_private.web_push_session(p_actor uuid) returns uuid
language plpgsql stable security definer set search_path='' as $$
declare raw text:=auth.jwt()->>'session_id'; sid uuid;
begin
 if p_actor is null or p_actor is distinct from auth.uid() or not coalesce(marketplace_private.is_verified_user(),false)
  or raw is null or raw !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
  raise exception 'Active verified session required.' using errcode='42501';
 end if;
 select s.id into sid from auth.sessions s join auth.users u on u.id=s.user_id
 where s.id=raw::uuid and s.user_id=p_actor and (s.not_after is null or s.not_after>statement_timestamp())
 and u.email_confirmed_at is not null and coalesce(u.role,'')<>'uu_admin_operator'
 and coalesce(u.email,'') !~* '@admin\.uu\.invalid$';
 if sid is null then raise exception 'Active verified session required.' using errcode='42501';end if;
 return sid;
end;$$;
create function marketplace_private.valid_web_push_endpoint(p_endpoint text) returns boolean
language sql immutable set search_path='' as $$
 select coalesce(octet_length(p_endpoint) between 1 and 2048
 and p_endpoint ~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|([a-z0-9-]+\.)+notify\.windows\.com|([a-z0-9-]+\.)+push\.apple\.com)/[^#]+$'
 and p_endpoint !~ '[^!-~]' and position(chr(92) in p_endpoint)=0,false);
$$;
create function public.marketplace_web_push_device(p_action text,p_expected_user uuid,p_subscription jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare sid uuid:=marketplace_private.web_push_session(p_expected_user); ep text; device uuid;
begin
 if p_action is null or p_action not in ('status','enable','disable') or jsonb_typeof(p_subscription) is distinct from 'object'
 or pg_column_size(p_subscription)>4096 then raise exception 'Invalid device request.' using errcode='23514';end if;
 ep:=p_subscription->>'endpoint';
 if jsonb_typeof(p_subscription->'endpoint') is distinct from 'string' or not marketplace_private.valid_web_push_endpoint(ep) then
 raise exception 'Unsupported push endpoint.' using errcode='23514';end if;
 if p_action='enable' then
  if (select array_agg(key order by key) from jsonb_object_keys(p_subscription) key) is distinct from array['auth','endpoint','p256dh']::text[]
   or jsonb_typeof(p_subscription->'auth') is distinct from 'string' or jsonb_typeof(p_subscription->'p256dh') is distinct from 'string'
   or coalesce(p_subscription->>'auth','') !~ '^[A-Za-z0-9_-]{22}$' or coalesce(p_subscription->>'p256dh','') !~ '^B[A-Za-z0-9_-]{86}$' then
   raise exception 'Invalid subscription keys.' using errcode='23514';end if;
  -- Per-account serialization bounds registrations; unique endpoint prevents cross-account reassignment.
  perform pg_advisory_xact_lock(hashtextextended('uu-web-push:'||p_expected_user::text,0));
  delete from marketplace_private.web_push_devices d where d.user_id=p_expected_user and not exists(
   select 1 from auth.sessions s where s.id=d.session_id and s.user_id=d.user_id and(s.not_after is null or s.not_after>statement_timestamp()));
  select d.id into device from marketplace_private.web_push_devices d where d.endpoint=ep and d.user_id=p_expected_user and d.session_id=sid
   and d.p256dh=p_subscription->>'p256dh' and d.auth_key=p_subscription->>'auth';
  if found then return jsonb_build_object('enabled',true);end if;
  if (select count(*) from marketplace_private.web_push_devices where user_id=p_expected_user)>=10 then
   raise exception 'Device limit reached.' using errcode='23514';end if;
  insert into marketplace_private.web_push_devices(user_id,session_id,endpoint,p256dh,auth_key)
   values(p_expected_user,sid,ep,p_subscription->>'p256dh',p_subscription->>'auth');
  return jsonb_build_object('enabled',true);
 end if;
 if (select array_agg(key order by key) from jsonb_object_keys(p_subscription) key) is distinct from array['endpoint']::text[] then
  raise exception 'Invalid device request.' using errcode='23514';end if;
 if p_action='disable' then
  delete from marketplace_private.web_push_devices where endpoint=ep and user_id=p_expected_user and session_id=sid;
  return jsonb_build_object('enabled',false);
 end if;
 return jsonb_build_object('enabled',exists(select 1 from marketplace_private.web_push_devices where endpoint=ep and user_id=p_expected_user and session_id=sid));
end;$$;

create function marketplace_private.enqueue_web_push() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 -- Explicit opt-in event set; no test events, ads, or historical backfill.
 if new.read_at is not null or not (new.event_type=any(array[
 'new_message','incoming_offer','incoming_counter_offer','offer_accepted','offer_declined','offer_closed','offer_withdrawn',
 'agreement_confirmation_required','agreement_other_confirmed','agreement_complete','payment_required','payment_paid','payment_failed',
 'seller_delivery_started','handoff_ready','handoff_confirmed','protection_started','protection_case_opened','order_completed','order_cancelled',
 'cancellation_requested','courier_shipped','courier_delivered','buyer_confirm_received','meetup_proposed','meetup_confirmed','meetup_declined',
 'meetup_24h','meetup_1h','reservation_expired','order_no_show_expired','delivery_claim_1h','delivery_payment_10m','payout_needs_attention','payout_paid',
 'external_exchange_buyer_confirmed','external_exchange_seller_confirmed','external_exchange_completed','external_exchange_disputed','external_exchange_cancelled',
 'shop_trial_activated','shop_membership_access_started','shop_membership_access_upgraded','shop_suspended','shop_reopened',
 'connected_bank_payout_paid','connected_bank_payout_failed','connected_bank_payout_canceled','order_refund_succeeded','order_refund_failed','order_refund_unresolved',
 'seller_transfer_succeeded','seller_transfer_failed','seller_transfer_unresolved','seller_transfer_reversed','seller_transfer_partially_reversed',
 'content_report_received','content_report_upheld','content_report_dismissed','content_report_reply','content_report_warning','content_report_correction',
 'listing_removed','listing_restored','shop_paused','shop_resumed','transaction_restricted','transaction_restriction_lifted']::text[])) then return new;end if;
 insert into marketplace_private.web_push_deliveries(device_id,notification_id)
 select d.id,new.id from marketplace_private.web_push_devices d join auth.sessions s on s.id=d.session_id and s.user_id=d.user_id
 where d.user_id=new.recipient_user_id and (s.not_after is null or s.not_after>statement_timestamp())
 on conflict(device_id,notification_id) do nothing;
 return new;
end;$$;
create trigger notification_web_push_enqueue after insert on public.notifications for each row execute function marketplace_private.enqueue_web_push();

create function public.marketplace_claim_web_push(p_limit integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 perform marketplace_private.require_notification_worker();
 if p_limit is null or p_limit not between 1 and 10 then raise exception 'Invalid batch size.' using errcode='23514';end if;
 -- Bounded cleanup; no credentials leave the database except to trusted worker claims.
 delete from marketplace_private.web_push_deliveries where id in (select id from marketplace_private.web_push_deliveries where expires_at<statement_timestamp()-interval '1 day' limit 500);
 with eligible as materialized (
  select q.id from marketplace_private.web_push_deliveries q
  join marketplace_private.web_push_devices d on d.id=q.device_id
  join auth.sessions s on s.id=d.session_id and s.user_id=d.user_id
  join auth.users u on u.id=d.user_id
  join public.notifications n on n.id=q.notification_id and n.recipient_user_id=d.user_id
  where q.expires_at>statement_timestamp() and q.attempts<5 and q.available_at<=statement_timestamp()
   and(q.state='queued' or(q.state='claimed' and q.lease_until<statement_timestamp()))
   and(s.not_after is null or s.not_after>statement_timestamp()) and u.email_confirmed_at is not null
   and coalesce(u.role,'')<>'uu_admin_operator' and coalesce(u.email,'') !~* '@admin\.uu\.invalid$' and n.read_at is null
  order by q.available_at,q.id limit p_limit for update of q skip locked
 ), claimed as (
  update marketplace_private.web_push_deliveries q set state='claimed',attempts=q.attempts+1,lease=gen_random_uuid(),lease_until=clock_timestamp()+interval '2 minutes'
  from eligible e where q.id=e.id returning q.*
 ) select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'lease',q.lease,'subscription',jsonb_build_object('endpoint',d.endpoint,'p256dh',d.p256dh,'auth',d.auth_key))),'[]'::jsonb)
 into result from claimed q join marketplace_private.web_push_devices d on d.id=q.device_id;
 return result;
end;$$;
create function public.marketplace_authorize_web_push(p_id uuid,p_lease uuid) returns boolean
language plpgsql stable security definer set search_path='' as $$
begin
 perform marketplace_private.require_notification_worker();
 return exists(select 1 from marketplace_private.web_push_deliveries q join marketplace_private.web_push_devices d on d.id=q.device_id
 join auth.sessions s on s.id=d.session_id and s.user_id=d.user_id join auth.users u on u.id=d.user_id
 join public.notifications n on n.id=q.notification_id and n.recipient_user_id=d.user_id
 where q.id=p_id and q.lease=p_lease and q.state='claimed' and q.lease_until>statement_timestamp() and q.expires_at>statement_timestamp()
 and(s.not_after is null or s.not_after>statement_timestamp()) and u.email_confirmed_at is not null and coalesce(u.role,'')<>'uu_admin_operator'
 and coalesce(u.email,'') !~* '@admin\.uu\.invalid$' and n.read_at is null);
end;$$;
create function public.marketplace_finish_web_push(p_id uuid,p_lease uuid,p_result text) returns boolean
language plpgsql security definer set search_path='' as $$
declare q marketplace_private.web_push_deliveries;
begin
 perform marketplace_private.require_notification_worker();
 if p_result is null or p_result not in ('sent','retry','gone','permanent','skipped') then raise exception 'Invalid result.' using errcode='23514';end if;
 select * into q from marketplace_private.web_push_deliveries where id=p_id and lease=p_lease and state='claimed' and lease_until>statement_timestamp() for update;
 if not found then return false;end if;
 if p_result='gone' then delete from marketplace_private.web_push_devices where id=q.device_id;return true;end if;
 update marketplace_private.web_push_deliveries set state=case when p_result='sent' then 'sent' when p_result='retry' and q.attempts<5 and q.expires_at>clock_timestamp()+interval '1 minute' then 'queued' else 'failed' end,
  lease=null,lease_until=null,available_at=clock_timestamp()+make_interval(mins=>least(30,q.attempts*q.attempts)) where id=q.id;
 return true;
end;$$;
create function public.marketplace_resolve_web_push(p_id uuid,p_expected_user uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare sid uuid:=marketplace_private.web_push_session(p_expected_user); result jsonb;
begin
 select jsonb_build_object('destination',n.destination,'eventType',n.event_type) into result
 from marketplace_private.web_push_deliveries q join marketplace_private.web_push_devices d on d.id=q.device_id
 join public.notifications n on n.id=q.notification_id and n.recipient_user_id=d.user_id
 where q.id=p_id and d.user_id=p_expected_user and d.session_id=sid and q.state in('claimed','sent') and q.expires_at>statement_timestamp();
 return result;
end;$$;
revoke all on function marketplace_private.web_push_session(uuid),marketplace_private.valid_web_push_endpoint(text),marketplace_private.enqueue_web_push() from public,anon,authenticated,service_role;
revoke all on function public.marketplace_web_push_device(text,uuid,jsonb),public.marketplace_resolve_web_push(uuid,uuid),public.marketplace_claim_web_push(integer),public.marketplace_authorize_web_push(uuid,uuid),public.marketplace_finish_web_push(uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_web_push_device(text,uuid,jsonb),public.marketplace_resolve_web_push(uuid,uuid) to authenticated;
grant execute on function public.marketplace_claim_web_push(integer),public.marketplace_authorize_web_push(uuid,uuid),public.marketplace_finish_web_push(uuid,uuid,text) to service_role;
commit;
