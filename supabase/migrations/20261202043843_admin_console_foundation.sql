-- Admin Console foundation. Requires both content-report migrations.
begin;
create table marketplace_private.admin_members (
 user_id uuid primary key references auth.users(id) on delete cascade,
 role text not null check (role in ('administrator','auditor')),
 granted_at timestamptz not null default clock_timestamp()
);
alter table marketplace_private.admin_members enable row level security;
revoke all on marketplace_private.admin_members from public,anon,authenticated,service_role;

-- Existing independent report moderator grant is intentionally not implied by admin membership.
create function marketplace_private.admin_console_access()
returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare actor uuid:=auth.uid(); member_role text; can_reports boolean;
begin
 if actor is null or not coalesce(marketplace_private.is_verified_user(),false) then
  raise exception 'Admin access required.' using errcode='42501';
 end if;
 select m.role into member_role from marketplace_private.admin_members m where m.user_id=actor;
 select exists(select 1 from marketplace_private.content_report_moderators m where m.user_id=actor) into can_reports;
 if member_role is null and not can_reports then raise exception 'Admin access required.' using errcode='42501'; end if;
 return jsonb_build_object('viewerId',actor,'role',coalesce(member_role,'report_moderator'),
  'reports',can_reports,'audit',coalesce(member_role in ('administrator','auditor'),false),
  'platform',coalesce(member_role='administrator',false));
end;$fn$;
revoke all on function marketplace_private.admin_console_access() from public,anon,authenticated,service_role;

-- Keep the exact existing report conflict predicates for every privileged read.
create function marketplace_private.admin_report_visible(r marketplace_private.content_reports, actor uuid)
returns boolean language sql stable set search_path='' as $fn$
 select actor is not null and r.reporter_id<>actor and r.target_owner_id<>actor and r.related_owner_id is distinct from actor
 and not exists(select 1 from public.shops s where r.target_kind='shop' and s.id=r.target_id and s.owner_id=actor)
 and not exists(select 1 from public.listings l where r.target_kind='product' and l.id=r.target_id and l.seller_id=actor)
 and not exists(select 1 from marketplace_private.reviews v where r.target_kind='review' and v.id=r.target_id and actor in(v.buyer_id,v.seller_id));
$fn$;
revoke all on function marketplace_private.admin_report_visible(marketplace_private.content_reports,uuid) from public,anon,authenticated,service_role;

create function public.marketplace_admin_overview()
returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare access jsonb:=marketplace_private.admin_console_access(); counts jsonb:=null; platform jsonb:=null;
begin
 if (access->>'reports')::boolean then
  select jsonb_build_object('pending',count(*) filter(where status='pending'),'upheld',count(*) filter(where status='upheld'),
   'dismissed',count(*) filter(where status='dismissed')) into counts
  from marketplace_private.content_reports r where marketplace_private.admin_report_visible(r,auth.uid());
 end if;
 if (access->>'platform')::boolean then
  select jsonb_build_object('profiles',(select count(*) from public.profiles),
    'shops',(select count(*) from public.shops),
    'availableListings',(select count(*) from public.listings where published_at is not null and status='available' and archived_at is null),
    'visibleReviews',(select count(*) from marketplace_private.reviews where moderation_status='visible')) into platform;
 end if;
 return jsonb_build_object('access',access,'reports',counts,'platform',platform);
end;$fn$;

create function public.marketplace_admin_reports(p_status text,p_kind text,p_limit integer,p_cursor_at timestamptz,p_cursor_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare access jsonb:=marketplace_private.admin_console_access(); result jsonb;
begin
 if not (access->>'reports')::boolean then raise exception 'Report moderation permission required.' using errcode='42501'; end if;
 if p_status is null or p_status not in ('pending','upheld','dismissed') or p_kind is null or p_kind not in ('all','shop','seller','product','review') or p_limit is null or p_limit not between 1 and 50 or (p_cursor_at is null)<>(p_cursor_id is null) or (p_cursor_at is not null and not isfinite(p_cursor_at)) then raise exception 'Invalid report page.' using errcode='23514'; end if;
 with candidates as (
  select r.id,r.target_id "targetId",r.target_kind "targetKind",r.target_name "targetName",r.photo_id "photoId",r.evidence,r.reason,r.details,r.status,r.created_at "createdAt",d.decision,d.note,d.decided_at "decidedAt",case when p_status='pending' then r.created_at else d.decided_at end as cursor_at
  from marketplace_private.content_reports r left join marketplace_private.content_report_decisions d on d.report_id=r.id
  where r.status=p_status and (p_kind='all' or r.target_kind=p_kind) and marketplace_private.admin_report_visible(r,auth.uid())
  and (p_cursor_at is null or (p_status='pending' and (r.created_at,r.id)>(p_cursor_at,p_cursor_id)) or (p_status<>'pending' and (d.decided_at,r.id)<(p_cursor_at,p_cursor_id)))
  order by case when p_status='pending' then r.created_at end asc,case when p_status<>'pending' then d.decided_at end desc,case when p_status='pending' then r.id end asc,r.id desc limit p_limit+1
 ), numbered as (
  select c.*,row_number() over(order by case when p_status='pending' then cursor_at end asc,case when p_status<>'pending' then cursor_at end desc,case when p_status='pending' then id end asc,id desc) as rn from candidates c
 )
 select jsonb_build_object('access',access,'rows',coalesce(jsonb_agg(to_jsonb(n)-'rn'-'cursor_at' order by rn) filter(where rn<=p_limit),'[]'::jsonb),
  'next',case when count(*)>p_limit then (select jsonb_build_object('at',cursor_at,'id',id) from numbered where rn=p_limit) else null end) into result from numbered n;
 return result;
end;$fn$;

-- Read the authoritative immutable decision record rather than duplicating it.
create function public.marketplace_admin_report_audit(p_limit integer,p_cursor_at timestamptz,p_cursor_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare access jsonb:=marketplace_private.admin_console_access(); result jsonb;
begin
 if not (access->>'audit')::boolean then raise exception 'Audit permission required.' using errcode='42501'; end if;
 if p_limit is null or p_limit not between 1 and 50 or (p_cursor_at is null)<>(p_cursor_id is null) or (p_cursor_at is not null and not isfinite(p_cursor_at)) then raise exception 'Invalid audit page.' using errcode='23514'; end if;
 with candidates as (
  select d.report_id as id,r.target_kind "targetKind",r.target_name "targetName",d.moderator_id "moderatorId",d.decision,d.note,d.decided_at "decidedAt"
  from marketplace_private.content_report_decisions d join marketplace_private.content_reports r on r.id=d.report_id
  where marketplace_private.admin_report_visible(r,auth.uid()) and (p_cursor_at is null or (d.decided_at,d.report_id)<(p_cursor_at,p_cursor_id))
  order by d.decided_at desc,d.report_id desc limit p_limit+1
 ), numbered as (select c.*,row_number() over(order by "decidedAt" desc,id desc) rn from candidates c)
 select jsonb_build_object('access',access,'rows',coalesce(jsonb_agg(to_jsonb(n)-'rn' order by rn) filter(where rn<=p_limit),'[]'::jsonb),
  'next',case when count(*)>p_limit then (select jsonb_build_object('at',"decidedAt",'id',id) from numbered where rn=p_limit) else null end) into result from numbered n;
 return result;
end;$fn$;
revoke all on function public.marketplace_admin_overview(),public.marketplace_admin_reports(text,text,integer,timestamptz,uuid),public.marketplace_admin_report_audit(integer,timestamptz,uuid) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_admin_overview(),public.marketplace_admin_reports(text,text,integer,timestamptz,uuid),public.marketplace_admin_report_audit(integer,timestamptz,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
