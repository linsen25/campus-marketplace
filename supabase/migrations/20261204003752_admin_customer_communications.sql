-- Single-recipient support communications only; no marketing, no order/finance writes.
begin;
create table marketplace_private.admin_customer_templates (
 id uuid primary key default gen_random_uuid(), name text not null check (char_length(name) between 1 and 80),
 subject text not null check(char_length(subject) between 1 and 120 and subject !~ '[[:cntrl:]]'),
 message text not null check(char_length(message) between 1 and 1000), revision integer not null default 1 check(revision>0),
 updated_by uuid, updated_at timestamptz not null default now(), archived boolean not null default false
);
create unique index admin_customer_template_name_unique on marketplace_private.admin_customer_templates(lower(name)) where not archived;
create table marketplace_private.admin_customer_messages (
 id uuid primary key, actor_id uuid not null, recipient_id uuid not null, recipient_name text not null,
 channel text not null check(channel in ('email','in_app','both')),
 subject text not null check(char_length(subject) between 1 and 120 and subject !~ '[[:cntrl:]]'),
 message text not null check(char_length(message) between 1 and 1000),
 created_at timestamptz not null default now(), in_app_state text not null check(in_app_state in ('not_requested','recorded','opt_out')),
 email_state text not null check(email_state in ('not_requested','queued','sending','accepted','retryable','failed','blocked','unknown')),
 envelope jsonb, provider_id text unique, provider_event text check(provider_event in ('sent','delivered','delivery_delayed','bounced','complained','failed','suppressed','opened','clicked','scheduled','canceled','queued')),
 observed_at timestamptz, attempts integer not null default 0 check(attempts between 0 and 5), first_attempt_at timestamptz,
 next_at timestamptz not null default now(), lease_id uuid, lease_actor uuid, lease_until timestamptz, error_code text,
 check((email_state='sending')=(lease_id is not null and lease_actor is not null and lease_until is not null)),
 check((email_state='accepted')=(provider_id is not null))
);
create index admin_customer_messages_recent on marketplace_private.admin_customer_messages(created_at desc,id desc);
create index admin_customer_messages_actor on marketplace_private.admin_customer_messages(actor_id,created_at);
create index admin_customer_messages_recipient on marketplace_private.admin_customer_messages(recipient_id,created_at);
create table marketplace_private.admin_customer_message_events (
 id uuid primary key default gen_random_uuid(), message_id uuid not null references marketplace_private.admin_customer_messages(id), actor_id uuid not null,
 action text not null, code text, at timestamptz not null default clock_timestamp()
);
create index admin_customer_message_events_recent on marketplace_private.admin_customer_message_events(at desc,id desc);
create table marketplace_private.admin_customer_template_events (
 id uuid primary key default gen_random_uuid(), template_id uuid not null references marketplace_private.admin_customer_templates(id), actor_id uuid not null,
 action text not null, revision integer not null, at timestamptz not null default clock_timestamp()
);
alter table marketplace_private.admin_customer_templates enable row level security;
alter table marketplace_private.admin_customer_messages enable row level security;
alter table marketplace_private.admin_customer_message_events enable row level security;
alter table marketplace_private.admin_customer_template_events enable row level security;
revoke all on marketplace_private.admin_customer_templates,marketplace_private.admin_customer_messages,marketplace_private.admin_customer_message_events,marketplace_private.admin_customer_template_events from public,anon,authenticated,service_role,uu_admin_operator;
insert into marketplace_private.admin_customer_templates(name,subject,message) values
 ('Customer Support','UU customer support','Thank you for contacting UU. We are writing about your support request.'),
 ('Account Notice','UU account notice','We are contacting you about your UU account. Please review the information below.'),
 ('Listing Assistance','UU listing assistance','We are contacting you about your listing. Please review the following information.'),
 ('Order Assistance','UU order assistance','We are contacting you about your order. Please review the information below.'),
 ('Payment Assistance','UU payment assistance','We are contacting you about your payment. Never share your card details or verification codes.'),
 ('Membership Assistance','UU membership assistance','We are contacting you about your shop membership.'),
 ('System Maintenance','UU service notice','We are contacting you about a service update affecting your account.');

-- Explicit narrow projection: never expose envelope, addresses, lease or provider ID.
create function marketplace_private.admin_customer_message_projection(m marketplace_private.admin_customer_messages) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object('id',m.id,'actorId',m.actor_id,'recipientId',m.recipient_id,'recipientName',m.recipient_name,
 'channel',m.channel,'subject',m.subject,'message',m.message,'at',m.created_at,'inAppState',m.in_app_state,
 'emailState',m.email_state,'providerEvent',m.provider_event,'observedAt',m.observed_at,'attempts',m.attempts,
 'retryAt',case when m.email_state='sending' then m.lease_until when m.email_state in('queued','retryable') then m.next_at else null end,'errorCode',m.error_code)
$$;
revoke all on function marketplace_private.admin_customer_message_projection(marketplace_private.admin_customer_messages) from public,anon,authenticated,service_role,uu_admin_operator;
create function public.marketplace_admin_customer_communications(p_action text,p_payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a jsonb:=marketplace_private.admin_console_access(); actor uuid:=auth.uid();
 m marketplace_private.admin_customer_messages; t marketplace_private.admin_customer_templates;
 rid uuid; mid uuid; sid uuid; needle text; subject_text text; message_text text; channel_text text; recipient_name_value text;
 app_state text; mail_state text; result jsonb; cursor_at timestamptz; cursor_id uuid; revision_number integer; event_action text;
begin
 if auth.role() is distinct from 'uu_admin_operator' or not exists (select 1 from marketplace_private.admin_operator_identities i join auth.users u on u.id=i.auth_id where u.id=actor and u.role='uu_admin_operator' and u.email_confirmed_at is not null and lower(u.email)=i.username||'@admin.uu.invalid') or not coalesce((a->>'audit')::boolean,false) then raise exception 'Communication permission required.' using errcode='42501';end if;
 if p_action is null or p_payload is null or jsonb_typeof(p_payload)<>'object' or octet_length(p_payload::text)>12000 then raise exception 'Invalid communication request.' using errcode='23514';end if;
 if p_action in('search','templates','save_template','archive_template','send') then
  if not (a->>'platform')::boolean then raise exception 'Administrator required.' using errcode='42501';end if;
  perform 1 from marketplace_private.admin_members where user_id=actor and role='administrator' for share;
  if not found then raise exception 'Administrator required.' using errcode='42501';end if;
 end if;
 if p_action='search' then
  needle:=lower(btrim(p_payload->>'search'));
  if needle is null or char_length(needle) not between 1 and 100 then raise exception 'Invalid recipient search.' using errcode='23514';end if;
  select coalesce(jsonb_agg(to_jsonb(q) order by q.username,q.id),'[]'::jsonb) into result from (
   select p.id,coalesce(p.username,p.display_name,'UU member') username,
    coalesce(n.in_app_notifications,true) "inAppAllowed",(coalesce(n.email_notifications,true) and u.email is not null) "emailAllowed"
   from public.profiles p join auth.users u on u.id=p.id left join public.notification_preferences n on n.user_id=p.id
   where u.role='authenticated' and u.email_confirmed_at is not null and (lower(coalesce(p.username,''))=needle or p.id::text=needle or strpos(lower(coalesce(p.username,'')),needle)>0)
   order by case when lower(coalesce(p.username,''))=needle or p.id::text=needle then 0 else 1 end,p.username,p.id limit 20)q;
 elsif p_action='templates' then
  select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'name',x.name,'subject',x.subject,'message',x.message,'revision',x.revision) order by x.name,x.id),'[]'::jsonb) into result from marketplace_private.admin_customer_templates x where not x.archived;
 elsif p_action in('save_template','archive_template') then
  sid:=(p_payload->>'id')::uuid; revision_number:=(p_payload->>'revision')::int;
  perform pg_advisory_xact_lock(hashtextextended('uu-admin-customer-templates',0));
  if p_action='archive_template' then
   update marketplace_private.admin_customer_templates set archived=true,revision=revision+1,updated_at=now(),updated_by=actor where id=sid and revision=revision_number and not archived returning * into t;
   if not found then raise exception 'Template changed; refresh.' using errcode='40001';end if;
   event_action:='archived';
  else
   needle:=btrim(p_payload->>'name');subject_text:=btrim(p_payload->>'subject');message_text:=btrim(p_payload->>'message');
   if needle is null or char_length(needle) not between 1 and 80 or needle ~ '[[:cntrl:]]' or subject_text is null or char_length(subject_text) not between 1 and 120 or subject_text ~ '[[:cntrl:]]' or message_text is null or char_length(message_text) not between 1 and 1000 or translate(message_text,chr(9)||chr(10)||chr(13),'') ~ '[[:cntrl:]]' then raise exception 'Invalid template.' using errcode='23514';end if;
   if sid is null then
    if (select count(*) from marketplace_private.admin_customer_templates where not archived)>=100 then raise exception 'Template limit reached.' using errcode='23514';end if;
    insert into marketplace_private.admin_customer_templates(name,subject,message,updated_by) values(needle,subject_text,message_text,actor) returning * into t;
    event_action:='created';
   else
    update marketplace_private.admin_customer_templates set name=needle,subject=subject_text,message=message_text,revision=revision+1,updated_by=actor,updated_at=now() where id=sid and revision=revision_number and not archived returning * into t;
    if not found then raise exception 'Template changed; refresh.' using errcode='40001';end if;
    event_action:='updated';
   end if;
  end if;
  insert into marketplace_private.admin_customer_template_events(template_id,actor_id,action,revision) values(t.id,actor,event_action,t.revision);
  result:=jsonb_build_object('id',t.id,'name',t.name,'subject',t.subject,'message',t.message,'revision',t.revision);
 elsif p_action='send' then
  mid:=(p_payload->>'id')::uuid;rid:=(p_payload->>'recipientId')::uuid;channel_text:=p_payload->>'channel';subject_text:=btrim(p_payload->>'subject');message_text:=btrim(p_payload->>'message');
  if mid is null or rid is null or channel_text is null or channel_text not in('email','in_app','both') or subject_text is null or char_length(subject_text) not between 1 and 120 or subject_text ~ '[[:cntrl:]]' or message_text is null or char_length(message_text) not between 1 and 1000 or translate(message_text,chr(9)||chr(10)||chr(13),'') ~ '[[:cntrl:]]' then raise exception 'Invalid communication.' using errcode='23514';end if;
  -- Serialize all support sends: limits are low and this also serializes command replay.
  perform pg_advisory_xact_lock(hashtextextended('uu-admin-customer-send',0));
  select * into m from marketplace_private.admin_customer_messages where id=mid;
  if found then
   if m.actor_id<>actor or m.recipient_id<>rid or m.channel<>channel_text or m.subject<>subject_text or m.message<>message_text then raise exception 'Command conflict.' using errcode='23514';end if;
   result:=marketplace_private.admin_customer_message_projection(m);
  else
   if (select count(*) from marketplace_private.admin_customer_messages where actor_id=actor and created_at>now()-interval '1 hour')>=20 or (select count(*) from marketplace_private.admin_customer_messages where recipient_id=rid and created_at>now()-interval '24 hours')>=5 then raise exception 'Support send limit reached.' using errcode='23514';end if;
   select coalesce(p.username,p.display_name,'UU member') into recipient_name_value from public.profiles p join auth.users u on u.id=p.id where p.id=rid and u.role='authenticated' and u.email_confirmed_at is not null for share of p,u;
   if not found then raise exception 'Verified recipient unavailable.' using errcode='23514';end if;
   perform 1 from public.notification_preferences where user_id=rid for share;
   app_state:=case when channel_text='email' then 'not_requested' when exists(select 1 from public.notification_preferences where user_id=rid and not in_app_notifications) then 'opt_out' else 'recorded' end;
   mail_state:=case when channel_text='in_app' then 'not_requested' when exists(select 1 from public.notification_preferences where user_id=rid and not email_notifications) then 'blocked' else 'queued' end;
   insert into marketplace_private.admin_customer_messages(id,actor_id,recipient_id,recipient_name,channel,subject,message,in_app_state,email_state,error_code)
    values(mid,actor,rid,recipient_name_value,channel_text,subject_text,message_text,app_state,mail_state,case when mail_state='blocked' then 'email_opt_out' end) returning * into m;
   if app_state='recorded' then
    perform marketplace_private.emit_authoritative_notification('admin-customer:'||mid::text,'admin_customer_message',rid,'INFORMATIONAL',jsonb_build_object('section','system','customerSubject',subject_text,'customerMessage',message_text),m.created_at);
    if not exists(select 1 from public.notifications n join marketplace_private.notification_events e on e.id=n.domain_event_id where n.recipient_user_id=rid and e.source_key='admin-customer:'||mid::text) then raise exception 'Notification not recorded.' using errcode='23514';end if;
   end if;
   insert into marketplace_private.admin_customer_message_events(message_id,actor_id,action,code) values(mid,actor,'created',app_state||':'||mail_state);
   result:=marketplace_private.admin_customer_message_projection(m);
  end if;
 elsif p_action='get' then
  mid:=(p_payload->>'id')::uuid;select * into m from marketplace_private.admin_customer_messages where id=mid;
  if not found then raise exception 'Message unavailable.' using errcode='23514';end if;
  result:=marketplace_private.admin_customer_message_projection(m);
 elsif p_action in('sent','logs') then
  cursor_at:=(p_payload->>'at')::timestamptz;cursor_id:=(p_payload->>'id')::uuid;
  if (cursor_at is null)<>(cursor_id is null) or (cursor_at is not null and not isfinite(cursor_at)) then raise exception 'Invalid cursor.' using errcode='23514';end if;
  if p_action='sent' then
   with candidates as (select x.id,x.created_at at,marketplace_private.admin_customer_message_projection(x) row_data from marketplace_private.admin_customer_messages x where cursor_at is null or (x.created_at,x.id)<(cursor_at,cursor_id) order by x.created_at desc,x.id desc limit 26), numbered as (select c.*,row_number() over(order by at desc,id desc) rn from candidates c)
   select jsonb_build_object('rows',coalesce(jsonb_agg(row_data order by rn) filter(where rn<=25),'[]'::jsonb),'next',case when count(*)>25 then (select jsonb_build_object('at',at,'id',id) from numbered where rn=25) else null end) into result from numbered;
  else
   with all_events as (select id,message_id "recordId",actor_id "actorId",action,code,at,'message' kind from marketplace_private.admin_customer_message_events union all select id,template_id,actor_id,action,revision::text,at,'template' from marketplace_private.admin_customer_template_events), candidates as (select * from all_events where cursor_at is null or (at,id)<(cursor_at,cursor_id) order by at desc,id desc limit 26), numbered as (select c.*,row_number() over(order by at desc,id desc) rn from candidates c)
   select jsonb_build_object('rows',coalesce(jsonb_agg(to_jsonb(numbered)-'rn' order by rn) filter(where rn<=25),'[]'::jsonb),'next',case when count(*)>25 then (select jsonb_build_object('at',at,'id',id) from numbered where rn=25) else null end) into result from numbered;
  end if;
 else raise exception 'Invalid action.' using errcode='23514';end if;
 return jsonb_build_object('access',a,'action',p_action,'data',result);
end;$$;
revoke all on function public.marketplace_admin_customer_communications(text,jsonb) from public,anon,authenticated,service_role,uu_admin_operator;
grant execute on function public.marketplace_admin_customer_communications(text,jsonb) to uu_admin_operator;

-- Service-only transport. The Edge Function verifies the real admin session first.
create function public.marketplace_admin_customer_mail(p_action text,p_actor uuid,p_id uuid,p_payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare m marketplace_private.admin_customer_messages; address text; sender text; test_recipient text; code text; state_value text; lease uuid; provider_id_value text; observation text; event_value text; now_at timestamptz:=clock_timestamp();
begin
 if auth.role() is distinct from 'service_role' or p_actor is null or p_id is null or p_payload is null or jsonb_typeof(p_payload)<>'object' then raise exception 'Trusted transport required.' using errcode='42501';end if;
 if p_action<>'finish' then
  perform 1 from marketplace_private.admin_members a join auth.users u on u.id=a.user_id where a.user_id=p_actor and a.role='administrator' and u.role='uu_admin_operator' and u.email_confirmed_at is not null and exists(select 1 from marketplace_private.admin_operator_identities i where i.auth_id=u.id and lower(u.email)=i.username||'@admin.uu.invalid') for share of a,u;
  if not found then raise exception 'Administrator required.' using errcode='42501';end if;
 end if;
 select * into m from marketplace_private.admin_customer_messages where id=p_id for update;
 if not found then raise exception 'Message unavailable.' using errcode='23514';end if;
 if p_action='claim' then
  if m.email_state not in('queued','retryable','sending') or (m.email_state='sending' and m.lease_until>now_at) or m.next_at>now_at then return jsonb_build_object('state',m.email_state);end if;
  if m.attempts>=5 or (m.first_attempt_at is not null and m.first_attempt_at<=now_at-interval '23 hours') then
   update marketplace_private.admin_customer_messages set email_state='unknown',error_code='retry_window_exhausted',lease_id=null,lease_actor=null,lease_until=null where id=p_id;
   insert into marketplace_private.admin_customer_message_events(message_id,actor_id,action,code) values(p_id,p_actor,'unknown','retry_window_exhausted');return jsonb_build_object('state','unknown');
  end if;
  select u.email into address from auth.users u join public.profiles p on p.id=u.id where u.id=m.recipient_id and u.role='authenticated' and u.email_confirmed_at is not null for share of u,p;
  perform 1 from public.notification_preferences where user_id=m.recipient_id for share;
  sender:=coalesce(m.envelope->>'from',p_payload->>'from');test_recipient:=p_payload->>'testRecipient';
  code:=case when address is null or char_length(address)>254 or address !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then 'recipient_unavailable'
   when exists(select 1 from public.notification_preferences where user_id=m.recipient_id and not email_notifications) then 'email_opt_out'
   when m.envelope is not null and m.envelope#>>'{to,0}' is distinct from address then 'recipient_changed'
   when sender is null or char_length(sender) not between 3 and 254 or sender ~ '[[:cntrl:]]' then 'sender_unavailable'
   when (p_payload->>'testOnly') is distinct from 'false' and (test_recipient is null or lower(address)<>lower(test_recipient)) then 'test_recipient_restricted'
   when sender ~* '@resend[.]dev([>[:space:]]|$)' and (test_recipient is null or lower(address)<>lower(test_recipient)) then 'test_recipient_restricted' end;
  if code is not null then
   -- Unknown previous attempt must not be described as unsent. Do not retry a changed envelope.
   state_value:=case when m.attempts>0 then 'unknown' else 'blocked' end;
   update marketplace_private.admin_customer_messages set email_state=state_value,error_code=code,lease_id=null,lease_actor=null,lease_until=null where id=p_id;
   insert into marketplace_private.admin_customer_message_events(message_id,actor_id,action,code) values(p_id,p_actor,state_value,code);return jsonb_build_object('state',state_value);end if;
  lease:=gen_random_uuid();
  update marketplace_private.admin_customer_messages set email_state='sending',attempts=attempts+1,first_attempt_at=coalesce(first_attempt_at,now_at),lease_id=lease,lease_actor=p_actor,lease_until=now_at+interval '3 minutes',error_code=null,
   envelope=coalesce(envelope,jsonb_build_object('from',sender,'to',jsonb_build_array(address),'subject',m.subject,'text','Usual & Unusual'||chr(10)||chr(10)||m.message||chr(10)||chr(10)||'UU Customer Support')) where id=p_id returning * into m;
  insert into marketplace_private.admin_customer_message_events(message_id,actor_id,action) values(p_id,p_actor,'claimed');
  return jsonb_build_object('state','claimed','id',m.id,'lease',lease,'envelope',m.envelope);
 elsif p_action='finish' then
  lease:=(p_payload->>'lease')::uuid;provider_id_value:=p_payload->>'providerId';code:=p_payload->>'code';
  if lease is null or (provider_id_value is null)=(code is null) or (provider_id_value is not null and provider_id_value !~ '^[A-Za-z0-9_-]{1,200}$') or (code is not null and code not in('timeout','rate_limited','provider_unavailable','provider_rejected')) then raise exception 'Invalid transport receipt.' using errcode='23514';end if;
  if m.email_state<>'sending' or m.lease_id is distinct from lease or m.lease_actor is distinct from p_actor or m.lease_until<=now_at then raise exception 'Stale mail lease.' using errcode='40001';end if;
  state_value:=case when provider_id_value is not null then 'accepted' when code='provider_rejected' then case when m.attempts=1 then 'failed' else 'unknown' end when m.attempts<5 then 'retryable' else 'unknown' end;
  update marketplace_private.admin_customer_messages set email_state=state_value,provider_id=provider_id_value,error_code=code,lease_id=null,lease_actor=null,lease_until=null,next_at=now_at+make_interval(secs=>case m.attempts when 1 then 60 when 2 then 300 when 3 then 900 else 3600 end) where id=p_id;
  insert into marketplace_private.admin_customer_message_events(message_id,actor_id,action,code) values(p_id,p_actor,state_value,code);return jsonb_build_object('state',state_value);
 elsif p_action='lookup' then
  if m.email_state<>'accepted' then raise exception 'No accepted provider receipt.' using errcode='23514';end if;
  return jsonb_build_object('state','accepted','providerId',m.provider_id,'observedAfter',now_at);
 elsif p_action='observe' then
  event_value:=p_payload->>'event';provider_id_value:=p_payload->>'providerId';
  if m.email_state<>'accepted' or provider_id_value is distinct from m.provider_id or event_value is null or event_value not in('sent','delivered','delivery_delayed','bounced','complained','failed','suppressed','opened','clicked','scheduled','canceled','queued') then raise exception 'Invalid provider observation.' using errcode='23514';end if;
  -- Record the provider's latest reported event, not an inferred delivery state.
  if (p_payload->>'observedAfter') is null or (p_payload->>'observedAfter')::timestamptz>now_at then raise exception 'Invalid observation time.' using errcode='23514';end if;
  if m.observed_at is not null and m.observed_at>=(p_payload->>'observedAfter')::timestamptz then return jsonb_build_object('state','accepted');end if;
  update marketplace_private.admin_customer_messages set provider_event=event_value,observed_at=(p_payload->>'observedAfter')::timestamptz where id=p_id;
  if m.provider_event is distinct from event_value then insert into marketplace_private.admin_customer_message_events(message_id,actor_id,action,code) values(p_id,p_actor,'provider_event',event_value);end if;
  return jsonb_build_object('state','accepted');
 else raise exception 'Invalid action.' using errcode='23514';end if;
end;$$;
revoke all on function public.marketplace_admin_customer_mail(text,uuid,uuid,jsonb) from public,anon,authenticated,service_role,uu_admin_operator;
grant execute on function public.marketplace_admin_customer_mail(text,uuid,uuid,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
