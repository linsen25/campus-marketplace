-- Report notifications and explicit moderation communications. No order, inventory or payment mutations.
begin;
create table marketplace_private.report_communications (
 id uuid primary key default gen_random_uuid(),
 report_id uuid not null references marketplace_private.content_reports(id),
 actor_id uuid not null,
 recipient_id uuid not null,
 kind text not null check(kind in ('reply','warning','correction')),
 message text not null check(char_length(message) between 1 and 1000 and message=btrim(message)),
 created_at timestamptz not null default clock_timestamp(),
 unique(report_id,kind), check(actor_id<>recipient_id)
);
create index report_communications_audit on marketplace_private.report_communications(created_at desc,id desc);
alter table marketplace_private.report_communications enable row level security;
revoke all on marketplace_private.report_communications from public,anon,authenticated,service_role,uu_admin_operator;

create function marketplace_private.project_report_received() returns trigger
language plpgsql security definer set search_path='' as $fn$
begin
 perform marketplace_private.emit_authoritative_notification('content-report:'||new.id::text||':received','content_report_received',new.reporter_id,'INFORMATIONAL',jsonb_build_object('section','system','reportId',new.id,'reportTarget',left(new.target_name,120)),new.created_at);
 return new;
end;$fn$;
create trigger report_received_notification after insert on marketplace_private.content_reports for each row execute function marketplace_private.project_report_received();
create function marketplace_private.project_report_decision() returns trigger
language plpgsql security definer set search_path='' as $fn$
declare r marketplace_private.content_reports;
begin
 select * into strict r from marketplace_private.content_reports where id=new.report_id;
 perform marketplace_private.emit_authoritative_notification('content-report:'||r.id::text||':'||new.decision,'content_report_'||new.decision,r.reporter_id,'INFORMATIONAL',jsonb_build_object('section','system','reportId',r.id,'reportTarget',left(r.target_name,120)),new.decided_at);
 return new;
end;$fn$;
create trigger report_decision_notification after insert on marketplace_private.content_report_decisions for each row execute function marketplace_private.project_report_decision();
revoke all on function marketplace_private.project_report_received(),marketplace_private.project_report_decision() from public,anon,authenticated,service_role,uu_admin_operator;

create function public.marketplace_admin_report_communications(p_report_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $fn$
declare a jsonb:=marketplace_private.admin_console_access(); r marketplace_private.content_reports;
begin
 if not (a->>'reports')::boolean then raise exception 'Report moderation permission required.' using errcode='42501'; end if;
 select * into r from marketplace_private.content_reports x where x.id=p_report_id and x.status in ('upheld','dismissed') and marketplace_private.admin_report_visible(x,auth.uid());
 if not found then raise exception 'Report unavailable.' using errcode='42501'; end if;
 return jsonb_build_object('reportId',r.id,'viewerId',auth.uid(),'status',r.status,'rows',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'kind',c.kind,'message',c.message,'createdAt',c.created_at) order by c.created_at,c.id) from marketplace_private.report_communications c where c.report_id=r.id),'[]'::jsonb));
end;$fn$;

create function public.marketplace_admin_send_report_communication(p_report_id uuid,p_kind text,p_message text) returns jsonb
language plpgsql security definer set search_path='' as $fn$
declare actor uuid:=auth.uid(); a jsonb:=marketplace_private.admin_console_access(); r marketplace_private.content_reports; c marketplace_private.report_communications; recipient uuid; current_owner uuid; message_text text:=regexp_replace(coalesce(p_message,''),'^[[:space:]]+|[[:space:]]+$','','g');
begin
 if not (a->>'reports')::boolean then raise exception 'Report moderation permission required.' using errcode='42501'; end if;
 perform 1 from marketplace_private.content_report_moderators where user_id=actor for share;
 if not found then raise exception 'Report moderation permission required.' using errcode='42501'; end if;
 if p_kind is null or p_kind not in ('reply','warning','correction') or char_length(message_text) not between 1 and 1000 or p_report_id is null then raise exception 'Invalid communication.' using errcode='23514'; end if;
 if p_kind<>'reply' then
  perform 1 from marketplace_private.admin_members where user_id=actor and role='administrator' for share;
  if not found then raise exception 'Administrator permission required.' using errcode='42501'; end if;
 end if;
 select * into r from marketplace_private.content_reports x where x.id=p_report_id and marketplace_private.admin_report_visible(x,actor) for update;
 if not found or r.status not in ('upheld','dismissed') or (p_kind<>'reply' and r.status<>'upheld') then raise exception 'Report unavailable for communication.' using errcode='42501'; end if;
 select * into c from marketplace_private.report_communications where report_id=r.id and kind=p_kind;
 if found then
  if c.actor_id=actor and c.message=message_text then return public.marketplace_admin_report_communications(r.id); end if;
  raise exception 'Communication already recorded.' using errcode='23505';
 end if;
 if p_kind='reply' then recipient:=r.reporter_id;
 else
  recipient:=r.target_owner_id;
  case r.target_kind
   when 'product' then select seller_id into current_owner from public.listings where id=r.target_id for share;
   when 'shop' then select owner_id into current_owner from public.shops where id=r.target_id for share;
   when 'seller' then select id into current_owner from public.profiles where id=r.target_id for share;
   when 'review' then select buyer_id into current_owner from marketplace_private.reviews where id=r.target_id for share;
  end case;
  if current_owner is distinct from recipient then raise exception 'Report owner changed or unavailable.' using errcode='23514'; end if;
 end if;
 if recipient=actor then raise exception 'Recipient unavailable.' using errcode='23514'; end if;
 perform 1 from public.profiles where id=recipient for key share;
 if not found then raise exception 'Recipient unavailable.' using errcode='23514'; end if;
 insert into marketplace_private.report_communications(report_id,actor_id,recipient_id,kind,message) values(r.id,actor,recipient,p_kind,message_text) returning * into c;
 -- Destination has only recipient-visible text, never reporter identity, evidence or internal notes.
 perform marketplace_private.emit_authoritative_notification('content-report:'||r.id::text||':communication:'||p_kind,'content_report_'||p_kind,recipient,case when p_kind='reply' then 'INFORMATIONAL' else 'ACTION_REQUIRED' end,jsonb_build_object('section','system','moderationMessage',c.message,'reportTarget',left(r.target_name,120)),c.created_at);
 if not exists(select 1 from public.notifications n join marketplace_private.notification_events e on e.id=n.domain_event_id where n.recipient_user_id=recipient and e.source_key='content-report:'||r.id::text||':communication:'||p_kind) then raise exception 'Notification not recorded.' using errcode='23514'; end if;
 return public.marketplace_admin_report_communications(r.id);
end;$fn$;
revoke all on function public.marketplace_admin_report_communications(uuid),public.marketplace_admin_send_report_communication(uuid,text,text) from public,anon,authenticated,service_role,uu_admin_operator;
grant execute on function public.marketplace_admin_report_communications(uuid),public.marketplace_admin_send_report_communication(uuid,text,text) to uu_admin_operator;
create or replace function public.marketplace_admin_report_audit(p_limit integer,p_cursor_at timestamptz,p_cursor_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare access jsonb:=marketplace_private.admin_console_access(); result jsonb;
begin
 if not (access->>'audit')::boolean then raise exception 'Audit permission required.' using errcode='42501'; end if;
 if p_limit is null or p_limit not between 1 and 50 or (p_cursor_at is null)<>(p_cursor_id is null) or (p_cursor_at is not null and not isfinite(p_cursor_at)) then raise exception 'Invalid audit page.' using errcode='23514'; end if;
 with events as (
  select d.report_id as id,r.target_kind "targetKind",r.target_name "targetName",d.moderator_id "moderatorId",d.decision,d.note,d.decided_at "decidedAt",null::text communication
  from marketplace_private.content_report_decisions d join marketplace_private.content_reports r on r.id=d.report_id
  where marketplace_private.admin_report_visible(r,auth.uid())
  union all
  select c.id,r.target_kind,r.target_name,c.actor_id,null::text,c.message,c.created_at,c.kind
  from marketplace_private.report_communications c join marketplace_private.content_reports r on r.id=c.report_id
  where marketplace_private.admin_report_visible(r,auth.uid())
 ), candidates as (
  select * from events where p_cursor_at is null or ("decidedAt",id)<(p_cursor_at,p_cursor_id)
  order by "decidedAt" desc,id desc limit p_limit+1
 ), numbered as (select c.*,row_number() over(order by "decidedAt" desc,id desc) rn from candidates c)
 select jsonb_build_object('access',access,'rows',coalesce(jsonb_agg(to_jsonb(n)-'rn' order by rn) filter(where rn<=p_limit),'[]'::jsonb),
  'next',case when count(*)>p_limit then (select jsonb_build_object('at',"decidedAt",'id',id) from numbered where rn=p_limit) else null end) into result from numbered n;
 return result;
end;$fn$;
revoke all on function public.marketplace_admin_report_audit(integer,timestamptz,uuid) from public,anon,service_role;
-- Existing authenticated/uu_admin_operator grants and runtime audit checks retained.
notify pgrst,'reload schema';
commit;
