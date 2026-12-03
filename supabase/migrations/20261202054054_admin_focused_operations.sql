-- Focused admin statistics and report-bound review detail. No data changes.
begin;
do $guard$
begin
 if (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.marketplace_admin_overview()')) is distinct from 'b6b4074549ed40567dd30df911788347'
 or (select md5(prosrc) from pg_proc where oid=to_regprocedure('marketplace_private.admin_console_access()')) is distinct from '77c9bed59955a0081b6eb165f5a5c5a1'
 or (select md5(prosrc) from pg_proc where oid=to_regprocedure('marketplace_private.admin_report_visible(marketplace_private.content_reports,uuid)')) is distinct from '615306a3116a5b49f6a249b3de09d866' then
  raise exception 'Admin authority changed since audit; migration stopped.';
 end if;
end;$guard$;
create or replace function public.marketplace_admin_overview()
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
    'visibleReviews',(select count(*) from marketplace_private.reviews where moderation_status='visible'),
    'totalListings',(select count(*) from public.listings),
    'listingFavorites',(select count(*) from public.listing_favorites),
    'shopFavorites',(select count(*) from public.shop_favorites),
    'totalReviews',(select count(*) from marketplace_private.reviews),
    'writtenComments',(select count(*) from marketplace_private.reviews where moderation_status='visible' and nullif(btrim(comment),'') is not null),
    'reviewReplies',(select count(*) from marketplace_private.review_replies q join marketplace_private.reviews r on r.id=q.review_id where r.moderation_status='visible')) into platform;
 end if;
 return jsonb_build_object('access',access,'reports',counts,'platform',platform);
end;$fn$;
create function public.marketplace_admin_reported_review(p_report_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare access jsonb:=marketplace_private.admin_console_access(); actor uuid:=auth.uid(); target uuid; result jsonb;
begin
 if not ((access->>'platform')::boolean and (access->>'reports')::boolean) then raise exception 'Administrator and report permission required.' using errcode='42501'; end if;
 select r.target_id into target from marketplace_private.content_reports r where r.id=p_report_id and r.target_kind='review' and marketplace_private.admin_report_visible(r,actor);
 if not found then raise exception 'Report not accessible.' using errcode='42501'; end if;
 select to_jsonb(q) into result from (
 select r.id,r.subject_type "subjectType",r.moderation_status status,r.reviewed_at "reviewedAt",r.rating_units "ratingUnits",r.comment,r.quick_tags "quickTags",coalesce(b.username,b.display_name,'UU member') "reviewerName",coalesce(s.username,s.display_name,'UU member') "sellerName",case when r.listing_id is not null then l.title when r.shop_id is not null then sh.name else coalesce(s.username,s.display_name,'UU member') end "targetName",
 (select coalesce(jsonb_agg(p.id order by p.slot),'[]'::jsonb) from marketplace_private.review_photo_sets ps join marketplace_private.review_photos p on p.order_id=ps.order_id where r.id in(ps.service_review_id,ps.product_review_id)) "photoIds"
 from marketplace_private.reviews r join public.profiles b on b.id=r.buyer_id join public.profiles s on s.id=r.seller_id left join public.listings l on l.id=r.listing_id left join public.shops sh on sh.id=r.shop_id
 where r.id=target and actor not in(r.buyer_id,r.seller_id)
 ) q;
 if result is null then raise exception 'Review not accessible.' using errcode='42501'; end if;
 return jsonb_build_object('access',access,'reportId',p_report_id,'rows',jsonb_build_array(result),'next',null);
end;$fn$;
revoke all on function public.marketplace_admin_reported_review(uuid) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_admin_reported_review(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
