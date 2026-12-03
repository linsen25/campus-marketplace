-- Reversible review moderation; depends on admin_console_foundation.
begin;
create table marketplace_private.admin_review_actions (
 action_id uuid primary key,
 review_id uuid not null references marketplace_private.reviews(id) on delete restrict,
 actor_id uuid not null,
 previous_status text not null check (previous_status in ('visible','hidden')),
 next_status text not null check (next_status in ('visible','hidden')),
 note text not null check (char_length(btrim(note)) between 1 and 1000),
 created_at timestamptz not null default clock_timestamp(),
 check (previous_status<>next_status)
);
create index admin_review_actions_recent on marketplace_private.admin_review_actions(created_at desc,action_id desc);
alter table marketplace_private.admin_review_actions enable row level security;
revoke all on marketplace_private.admin_review_actions from public,anon,authenticated,service_role;

create function public.marketplace_admin_reviews(p_status text,p_kind text,p_limit integer,p_cursor_at timestamptz,p_cursor_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare access jsonb:=marketplace_private.admin_console_access(); result jsonb;
begin
 if not (access->>'platform')::boolean then raise exception 'Administrator required.' using errcode='42501'; end if;
 if p_status is null or p_status not in ('all','visible','hidden','removed') or p_kind is null or p_kind not in ('all','resale_seller','shop','shop_product','resale_product') or p_limit is null or p_limit not between 1 and 50 or (p_cursor_at is null)<>(p_cursor_id is null) or (p_cursor_at is not null and not isfinite(p_cursor_at)) then raise exception 'Invalid review page.' using errcode='23514'; end if;
 with candidates as (
 select r.id,r.subject_type "subjectType",r.moderation_status status,r.reviewed_at "reviewedAt",r.rating_units "ratingUnits",r.comment,r.quick_tags "quickTags",coalesce(b.username,b.display_name,'UU member') "reviewerName",coalesce(s.username,s.display_name,'UU member') "sellerName",case when r.listing_id is not null then l.title when r.shop_id is not null then sh.name else coalesce(s.username,s.display_name,'UU member') end "targetName",
 (select coalesce(jsonb_agg(p.id order by p.slot),'[]'::jsonb) from marketplace_private.review_photo_sets ps join marketplace_private.review_photos p on p.order_id=ps.order_id where r.id in(ps.service_review_id,ps.product_review_id)) "photoIds"
 from marketplace_private.reviews r join public.profiles b on b.id=r.buyer_id join public.profiles s on s.id=r.seller_id left join public.listings l on l.id=r.listing_id left join public.shops sh on sh.id=r.shop_id
 where auth.uid() not in(r.buyer_id,r.seller_id) and (p_status='all' or r.moderation_status=p_status) and (p_kind='all' or r.subject_type=p_kind) and (p_cursor_at is null or (r.reviewed_at,r.id)<(p_cursor_at,p_cursor_id))
 order by r.reviewed_at desc,r.id desc limit p_limit+1
 ), numbered as (select c.*,row_number() over(order by "reviewedAt" desc,id desc) rn from candidates c)
 select jsonb_build_object('access',access,'rows',coalesce(jsonb_agg(to_jsonb(n)-'rn' order by rn) filter(where rn<=p_limit),'[]'::jsonb),'next',case when count(*)>p_limit then (select jsonb_build_object('at',"reviewedAt",'id',id) from numbered where rn=p_limit) else null end) into result from numbered n;
 return result;
end;$fn$;

create function public.marketplace_admin_set_review_status(p_review_id uuid,p_action_id uuid,p_expected text,p_next text,p_note text)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare actor uuid:=auth.uid(); r marketplace_private.reviews; prior marketplace_private.admin_review_actions; reason text:=btrim(p_note);
begin
 if actor is null or not coalesce(marketplace_private.is_verified_user(),false) then raise exception 'Administrator required.' using errcode='42501'; end if;
 perform 1 from marketplace_private.admin_members m where m.user_id=actor and m.role='administrator' for share;
 if not found then raise exception 'Administrator required.' using errcode='42501'; end if;
 if p_review_id is null or p_action_id is null or p_expected is null or p_next is null or p_expected not in ('visible','hidden') or p_next not in ('visible','hidden') or p_expected=p_next or reason is null or char_length(reason) not between 1 and 1000 then raise exception 'Invalid review action.' using errcode='23514'; end if;
 select * into r from marketplace_private.reviews where id=p_review_id for update;
 if not found or actor in(r.buyer_id,r.seller_id) then raise exception 'Review not accessible.' using errcode='42501'; end if;
 select * into prior from marketplace_private.admin_review_actions where action_id=p_action_id;
 if found then
  if prior.review_id<>p_review_id or prior.actor_id<>actor or prior.previous_status<>p_expected or prior.next_status<>p_next or prior.note<>reason then raise exception 'Review action conflict.' using errcode='23505'; end if;
  return jsonb_build_object('reviewId',p_review_id,'actionId',p_action_id,'status',prior.next_status);
 end if;
 if r.moderation_status<>p_expected then raise exception 'Review status changed.' using errcode='23505'; end if;
 insert into marketplace_private.admin_review_actions(action_id,review_id,actor_id,previous_status,next_status,note) values(p_action_id,p_review_id,actor,p_expected,p_next,reason);
 update marketplace_private.reviews set moderation_status=p_next where id=p_review_id;
 return jsonb_build_object('reviewId',p_review_id,'actionId',p_action_id,'status',p_next);
end;$fn$;

create function public.marketplace_admin_review_audit(p_limit integer,p_cursor_at timestamptz,p_cursor_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare access jsonb:=marketplace_private.admin_console_access(); result jsonb;
begin
 if not (access->>'audit')::boolean then raise exception 'Audit permission required.' using errcode='42501'; end if;
 if p_limit is null or p_limit not between 1 and 50 or (p_cursor_at is null)<>(p_cursor_id is null) or (p_cursor_at is not null and not isfinite(p_cursor_at)) then raise exception 'Invalid audit page.' using errcode='23514'; end if;
 with candidates as (select a.action_id id,a.review_id "reviewId",a.actor_id "actorId",a.previous_status "previousStatus",a.next_status "nextStatus",a.note,a.created_at "createdAt" from marketplace_private.admin_review_actions a join marketplace_private.reviews r on r.id=a.review_id where auth.uid() not in(r.buyer_id,r.seller_id) and (p_cursor_at is null or (a.created_at,a.action_id)<(p_cursor_at,p_cursor_id)) order by a.created_at desc,a.action_id desc limit p_limit+1),
 numbered as (select c.*,row_number() over(order by "createdAt" desc,id desc) rn from candidates c)
 select jsonb_build_object('access',access,'rows',coalesce(jsonb_agg(to_jsonb(n)-'rn' order by rn) filter(where rn<=p_limit),'[]'::jsonb),'next',case when count(*)>p_limit then (select jsonb_build_object('at',"createdAt",'id',id) from numbered where rn=p_limit) else null end) into result from numbered n;
 return result;
end;$fn$;

-- Original attached photos are retained, even if the review is hidden. A report moderator may only access the exact reported photo of a conflict-free report.
create function public.marketplace_admin_review_photo_path(p_review_id uuid,p_photo_id uuid,p_report_id uuid default null)
returns text language plpgsql stable security definer set search_path='' as $fn$
declare access jsonb:=marketplace_private.admin_console_access(); actor uuid:=auth.uid(); result text;
begin
 if p_report_id is null then
  if not (access->>'platform')::boolean then raise exception 'Administrator required.' using errcode='42501';end if;
 else
  if not (access->>'reports')::boolean or not exists(select 1 from marketplace_private.content_reports r where r.id=p_report_id and r.target_kind='review' and r.target_id=p_review_id and r.photo_id=p_photo_id and marketplace_private.admin_report_visible(r,actor)) then raise exception 'Report photo not accessible.' using errcode='42501';end if;
 end if;
 select p.object_path into result from marketplace_private.reviews r join marketplace_private.review_photo_sets s on r.id in(s.service_review_id,s.product_review_id) join marketplace_private.review_photos p on p.order_id=s.order_id where r.id=p_review_id and p.id=p_photo_id and actor not in(r.buyer_id,r.seller_id);
 return result;
end;$fn$;
revoke all on function public.marketplace_admin_reviews(text,text,integer,timestamptz,uuid),public.marketplace_admin_set_review_status(uuid,uuid,text,text,text),public.marketplace_admin_review_audit(integer,timestamptz,uuid),public.marketplace_admin_review_photo_path(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_admin_reviews(text,text,integer,timestamptz,uuid),public.marketplace_admin_set_review_status(uuid,uuid,text,text,text),public.marketplace_admin_review_audit(integer,timestamptz,uuid),public.marketplace_admin_review_photo_path(uuid,uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
