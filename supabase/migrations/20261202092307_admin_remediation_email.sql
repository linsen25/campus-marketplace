begin;
-- Dedicated, manually requested remediation notices. No transaction or notification-worker changes.
create table marketplace_private.admin_remediation_mail (
 report_id uuid primary key references marketplace_private.content_reports(id) on delete restrict,
 recipient_id uuid not null, instruction text not null check(char_length(instruction) between 1 and 1000), envelope jsonb not null,
 state text not null check(state in ('sending','accepted','retryable','failed')),
 attempts integer not null check(attempts between 1 and 5),
 first_at timestamptz not null default clock_timestamp(),
 lease_id uuid, lease_actor uuid, lease_until timestamptz, next_at timestamptz not null default clock_timestamp(),
 provider_id text, error_code text,
 check((state='sending' and lease_id is not null and lease_actor is not null and lease_until is not null) or (state<>'sending' and lease_id is null and lease_actor is null and lease_until is null)),
 check((state='accepted')=(provider_id is not null))
);
create table marketplace_private.admin_remediation_mail_events (
 id uuid primary key default gen_random_uuid(), report_id uuid not null references marketplace_private.admin_remediation_mail(report_id),
 actor_id uuid not null, action text not null check(action in ('requested','retried','accepted','retryable','failed')),
 note text not null check(char_length(note) between 1 and 1000), at timestamptz not null default clock_timestamp()
);
create index admin_remediation_mail_events_cursor on marketplace_private.admin_remediation_mail_events(at desc,id desc);
alter table marketplace_private.admin_remediation_mail enable row level security;
alter table marketplace_private.admin_remediation_mail_events enable row level security;
revoke all on marketplace_private.admin_remediation_mail,marketplace_private.admin_remediation_mail_events from public,anon,authenticated,service_role;

-- Only a verified administrator who also holds the report-moderator grant.
-- p_actor is supplied by the trusted Edge function after live Auth verification, never by the browser.
create function marketplace_private.remediation_case(p_report uuid,p_actor uuid) returns marketplace_private.content_reports
language plpgsql stable security definer set search_path='' as $fn$
declare r marketplace_private.content_reports;
begin
 if p_actor is null or not exists(select 1 from auth.users u where u.id=p_actor and u.email_confirmed_at is not null)
 or not exists(select 1 from marketplace_private.admin_members m where m.user_id=p_actor and m.role='administrator')
 or not exists(select 1 from marketplace_private.content_report_moderators m where m.user_id=p_actor) then raise exception 'Remediation permission required.' using errcode='42501'; end if;
 select * into r from marketplace_private.content_reports x where x.id=p_report and x.status='upheld' and marketplace_private.admin_report_visible(x,p_actor)
 and exists(select 1 from marketplace_private.content_report_decisions d where d.report_id=x.id and d.decision='upheld');
 if not found then raise exception 'Report unavailable.' using errcode='42501'; end if;
 return r;
end;$fn$;
revoke all on function marketplace_private.remediation_case(uuid,uuid) from public,anon,authenticated,service_role;

create function public.marketplace_admin_remediation_status(p_report_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $fn$
declare r marketplace_private.content_reports; m marketplace_private.admin_remediation_mail; s text; blocked text;
begin
 r:=marketplace_private.remediation_case(p_report_id,auth.uid());
 select * into m from marketplace_private.admin_remediation_mail where report_id=r.id;
 if not exists(select 1 from auth.users u where u.id=r.target_owner_id and u.email_confirmed_at is not null and nullif(u.email,'') is not null) then blocked:='recipient_unavailable';
 elsif exists(select 1 from public.notification_preferences p where p.user_id=r.target_owner_id and not p.email_notifications) then blocked:='email_opt_out'; end if;
 s:=coalesce(m.state,'none');
 if s='sending' and m.lease_until<=clock_timestamp() then s:='retryable'; end if;
 if s='retryable' and (m.attempts>=5 or m.first_at<=clock_timestamp()-interval '23 hours') then s:='expired'; end if;
 return jsonb_build_object('viewerId',auth.uid(),'reportId',r.id,'state',s,'blocked',blocked,'attempts',coalesce(m.attempts,0),'retryAt',case when s='retryable' then greatest(m.next_at,coalesce(m.lease_until,m.next_at)) else null end,'errorCode',m.error_code,'instruction',m.instruction);
end;$fn$;
revoke all on function public.marketplace_admin_remediation_status(uuid) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_admin_remediation_status(uuid) to authenticated;

create function public.marketplace_admin_remediation_claim(p_report_id uuid,p_actor uuid,p_instruction text,p_from text,p_test_recipient text) returns jsonb
language plpgsql security definer set search_path='' as $fn$
declare r marketplace_private.content_reports; m marketplace_private.admin_remediation_mail; address text; message text; instruction text:=btrim(coalesce(p_instruction,'')); lease uuid:=gen_random_uuid(); event_action text;
begin
 -- Lock the current grants before any send lease can be issued.
 perform 1 from marketplace_private.admin_members where user_id=p_actor and role='administrator' for share;
 if not found then raise exception 'Remediation permission required.' using errcode='42501'; end if;
 perform 1 from marketplace_private.content_report_moderators where user_id=p_actor for share;
 if not found then raise exception 'Remediation permission required.' using errcode='42501'; end if;
 r:=marketplace_private.remediation_case(p_report_id,p_actor);
 perform 1 from marketplace_private.content_reports where id=r.id for update;
 select * into m from marketplace_private.admin_remediation_mail where report_id=r.id for update;
 if m.state='accepted' or m.state='failed' then return jsonb_build_object('state',m.state); end if;
 if m.state='sending' and m.lease_until>clock_timestamp() then return jsonb_build_object('state','sending'); end if;
 if m.report_id is not null and (m.attempts>=5 or m.first_at<=clock_timestamp()-interval '23 hours') then
  update marketplace_private.admin_remediation_mail set state='failed',error_code='retry_window_exhausted',lease_id=null,lease_actor=null,lease_until=null where report_id=r.id;
  insert into marketplace_private.admin_remediation_mail_events(report_id,actor_id,action,note) values(r.id,p_actor,'failed','retry_window_exhausted');
  return jsonb_build_object('state','failed');
 end if;
 if m.report_id is not null and m.next_at>clock_timestamp() then return jsonb_build_object('state','retryable'); end if;
 select u.email into address from auth.users u where u.id=r.target_owner_id and u.email_confirmed_at is not null for share;
 if address is null or char_length(address)>254 or address !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then return jsonb_build_object('state','blocked','code','recipient_unavailable'); end if;
 if exists(select 1 from public.notification_preferences p where p.user_id=r.target_owner_id and not p.email_notifications) then return jsonb_build_object('state','blocked','code','email_opt_out'); end if;
 if p_from is null or char_length(p_from) not between 3 and 254 or p_from ~ '[[:cntrl:]]' then raise exception 'Invalid sender configuration.' using errcode='23514'; end if;
 if m.report_id is not null then
  if m.recipient_id<>r.target_owner_id or m.envelope->'to'->>0<>address then
   update marketplace_private.admin_remediation_mail set state='failed',error_code='recipient_changed',lease_id=null,lease_actor=null,lease_until=null where report_id=r.id;
   insert into marketplace_private.admin_remediation_mail_events(report_id,actor_id,action,note) values(r.id,p_actor,'failed','recipient_changed');
   return jsonb_build_object('state','failed');
  end if;
  if instruction<>'' then raise exception 'Retry uses the original instruction.' using errcode='23514'; end if;
  -- Preserve the first envelope, including sender. Never redirect test mail.
  p_from:=m.envelope->>'from';
 end if;
 if p_from ~* '@resend[.]dev([>[:space:]]|$)' and (p_test_recipient is null or address<>p_test_recipient) then return jsonb_build_object('state','blocked','code','test_sender_recipient_restricted'); end if;
 if m.report_id is null then
  if char_length(instruction) not between 1 and 1000 then raise exception 'Correction instruction required.' using errcode='23514'; end if;
  -- Do not copy reporter statements, evidence, internal decision notes or reporter identity.
  message:='Usual & Unusual'||chr(10)||chr(10)||'A report regarding your '||case r.target_kind when 'seller' then 'seller profile' when 'product' then 'product listing' when 'shop' then 'shop' else 'review' end||' was upheld after moderation.'||chr(10)||'Case reference: '||r.id::text||chr(10)||chr(10)||'Requested correction:'||chr(10)||instruction||chr(10)||chr(10)||'Please review and correct the identified issue. This notice does not itself change your account, listing, shop, orders or payments.';
  insert into marketplace_private.admin_remediation_mail(report_id,recipient_id,instruction,envelope,state,attempts,lease_id,lease_actor,lease_until)
   values(r.id,r.target_owner_id,instruction,jsonb_build_object('from',p_from,'to',jsonb_build_array(address),'subject','UU moderation — correction requested','text',message),'sending',1,lease,p_actor,clock_timestamp()+interval '3 minutes') returning * into m;
  event_action:='requested';
 else
  update marketplace_private.admin_remediation_mail set state='sending',attempts=attempts+1,lease_id=lease,lease_actor=p_actor,lease_until=clock_timestamp()+interval '3 minutes',error_code=null where report_id=r.id returning * into m;
  event_action:='retried';
 end if;
 insert into marketplace_private.admin_remediation_mail_events(report_id,actor_id,action,note) values(r.id,p_actor,event_action,case when event_action='requested' then m.instruction else 'Attempt '||m.attempts::text end);
 return jsonb_build_object('state','claimed','leaseId',lease,'reportId',r.id,'envelope',m.envelope);
end;$fn$;
revoke all on function public.marketplace_admin_remediation_claim(uuid,uuid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_admin_remediation_claim(uuid,uuid,text,text,text) to service_role;

create function public.marketplace_admin_remediation_finish(p_report_id uuid,p_actor uuid,p_lease uuid,p_provider_id text,p_error text,p_retry boolean) returns boolean
language plpgsql security definer set search_path='' as $fn$
declare m marketplace_private.admin_remediation_mail; outcome text;
begin
 -- A result for a previously authorized lease may be recorded even if the operator's grant has since been revoked.
 -- Bind to the exact actor recorded when that lease was issued.
 if p_actor is null or p_lease is null or p_retry is null or (p_provider_id is null)=(p_error is null)
 or (p_provider_id is not null and p_provider_id !~ '^[A-Za-z0-9_-]{1,200}$')
 or (p_error is not null and p_error not in ('timeout','rate_limited','provider_unavailable','provider_rejected')) then raise exception 'Invalid mail outcome.' using errcode='23514'; end if;
 select * into m from marketplace_private.admin_remediation_mail where report_id=p_report_id and state='sending' and lease_id=p_lease and lease_actor=p_actor and lease_until>clock_timestamp() for update;
 if not found then return false; end if;
 outcome:=case when p_provider_id is not null then 'accepted' when p_retry and m.attempts<5 then 'retryable' else 'failed' end;
 update marketplace_private.admin_remediation_mail set state=outcome,provider_id=p_provider_id,error_code=p_error,lease_id=null,lease_actor=null,lease_until=null,next_at=clock_timestamp()+make_interval(secs=>case m.attempts when 1 then 60 when 2 then 300 when 3 then 900 else 3600 end) where report_id=m.report_id;
 insert into marketplace_private.admin_remediation_mail_events(report_id,actor_id,action,note) values(m.report_id,p_actor,outcome,coalesce(p_error,'Resend accepted the request; delivery is not confirmed.'));
 return true;
end;$fn$;
revoke all on function public.marketplace_admin_remediation_finish(uuid,uuid,uuid,text,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_admin_remediation_finish(uuid,uuid,uuid,text,text,boolean) to service_role;

create function public.marketplace_admin_remediation_audit(p_limit integer,p_cursor_at timestamptz,p_cursor_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $fn$
declare access jsonb:=marketplace_private.admin_console_access(); result jsonb;
begin
 if not (access->>'audit')::boolean then raise exception 'Audit permission required.' using errcode='42501'; end if;
 if p_limit is null or p_limit not between 1 and 50 or (p_cursor_at is null)<>(p_cursor_id is null) or (p_cursor_at is not null and not isfinite(p_cursor_at)) then raise exception 'Invalid audit page.' using errcode='23514'; end if;
 with candidates as (select e.id,e.at,e.actor_id "actorId",e.action,e.note,r.target_kind "targetKind",r.target_name "targetName" from marketplace_private.admin_remediation_mail_events e join marketplace_private.content_reports r on r.id=e.report_id where marketplace_private.admin_report_visible(r,auth.uid()) and (p_cursor_at is null or (e.at,e.id)<(p_cursor_at,p_cursor_id)) order by e.at desc,e.id desc limit p_limit+1), numbered as (select c.*,row_number() over(order by at desc,id desc) rn from candidates c)
 select jsonb_build_object('access',access,'rows',coalesce(jsonb_agg(to_jsonb(n)-'rn' order by rn) filter(where rn<=p_limit),'[]'::jsonb),'next',case when count(*)>p_limit then (select jsonb_build_object('at',at,'id',id) from numbered where rn=p_limit) else null end) into result from numbered n;
 return result;
end;$fn$;
revoke all on function public.marketplace_admin_remediation_audit(integer,timestamptz,uuid) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_admin_remediation_audit(integer,timestamptz,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
