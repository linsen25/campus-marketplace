-- Extend the pre-existing Shop Report authority into one content-report queue.
begin;
drop function public.marketplace_submit_shop_report(uuid,uuid,text,text);
drop function public.marketplace_list_shop_reports(text);
drop function public.marketplace_decide_shop_report(uuid,text,text);
alter table marketplace_private.shop_reports rename to content_reports;
alter table marketplace_private.shop_report_moderators rename to content_report_moderators;
alter table marketplace_private.shop_report_decisions rename to content_report_decisions;
alter table marketplace_private.content_reports rename column shop_id to target_id;
alter table marketplace_private.content_reports rename column shop_owner_id to target_owner_id;
alter table marketplace_private.content_reports rename column shop_name to target_name;
alter table marketplace_private.content_reports add column target_kind text not null default 'shop';
alter table marketplace_private.content_reports add column photo_id uuid;
alter table marketplace_private.content_reports add column related_owner_id uuid;
alter table marketplace_private.content_reports add column evidence jsonb not null default '{}'::jsonb;
alter table marketplace_private.content_reports drop constraint shop_reports_reason_check;
alter table marketplace_private.content_reports add constraint content_report_reason_check check ((target_kind='shop' and reason in ('logo','name','description','about','prohibited_products','fraud','misleading','harassment','other')) or
    (target_kind='seller' and reason in ('avatar','name','about','fraud','harassment','other')) or
    (target_kind='product' and reason in ('photo','title','description','misleading','prohibited_products','counterfeit','other')) or
    (target_kind='review' and reason in ('photo','comment','spam','harassment','privacy','other')));
alter table marketplace_private.content_reports add constraint content_report_photo_check check ((reason='photo')=(photo_id is not null));
drop index marketplace_private.shop_reports_one_pending;
create unique index content_reports_one_pending on marketplace_private.content_reports(reporter_id,target_kind,target_id) where status='pending';

create function public.marketplace_submit_content_report(p_target_kind text,p_target_id uuid,p_action_id uuid,p_reason text,p_details text,p_photo_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare
 actor uuid:=auth.uid(); prior marketplace_private.content_reports;
 normalized text:=regexp_replace(coalesce(p_details,''),'^[[:space:]]+|[[:space:]]+$','','g');
 owner_id uuid; related_id uuid; title_text text; snapshot jsonb; target_shop public.shops; target_listing public.listings; target_review marketplace_private.reviews; target_profile public.profiles;
begin
 if actor is null or not coalesce(marketplace_private.is_verified_user(),false) then raise exception 'Verified account required.' using errcode='42501'; end if;
 if p_target_id is null or p_action_id is null or p_target_kind is null or p_reason is null or not coalesce(((p_target_kind='shop' and p_reason in ('logo','name','description','about','prohibited_products','fraud','misleading','harassment','other')) or
    (p_target_kind='seller' and p_reason in ('avatar','name','about','fraud','harassment','other')) or
    (p_target_kind='product' and p_reason in ('photo','title','description','misleading','prohibited_products','counterfeit','other')) or
    (p_target_kind='review' and p_reason in ('photo','comment','spam','harassment','privacy','other'))),false)
   or char_length(normalized)>1000 or (p_reason='other' and normalized='') or ((p_reason='photo')<>(p_photo_id is not null)) then
   raise exception 'Invalid report fields.' using errcode='23514'; end if;
 -- All four kinds share the same quota and retry serialization.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('uu-shop-report:'||actor::text,0));
 select * into prior from marketplace_private.content_reports where reporter_id=actor and action_id=p_action_id;
 if found then
   if prior.target_kind<>p_target_kind or prior.target_id<>p_target_id or prior.reason<>p_reason or prior.details<>normalized or prior.photo_id is distinct from p_photo_id then raise exception 'Report command conflict.' using errcode='23505'; end if;
   return jsonb_build_object('reportId',prior.id,'outcome','received');
 end if;
 if p_target_kind='shop' then
   select * into target_shop from public.shops where id=p_target_id for share;
   if found and marketplace_private.public_shop_eligibility(target_shop.owner_id) is not null then
     owner_id:=target_shop.owner_id; title_text:=target_shop.name;
     snapshot:=jsonb_build_object('name',target_shop.name,'category',target_shop.category,'description',target_shop.description,'about',target_shop.about,'imageUrl',(select '/api/shop/logo-image/'||p.username from public.profiles p where p.id=target_shop.owner_id and p.username ~ '^[A-Za-z0-9_]{3,20}$'));
   end if;
 elsif p_target_kind='seller' then
   select * into target_profile from public.profiles where id=p_target_id and username is not null for share;
   if found then
     owner_id:=target_profile.id; title_text:=target_profile.display_name;
     snapshot:=jsonb_build_object('name',target_profile.display_name,'username',target_profile.username,'about',coalesce((select about from public.resale_seller_profiles where user_id=target_profile.id),''),'imageUrl',case when target_profile.avatar_path ~ ('^'||target_profile.id::text||'/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]webp$') then '/api/profile/avatar/'||target_profile.id::text||'?v='||substring(target_profile.avatar_path from 38 for 36) end);
   end if;
 elsif p_target_kind='product' then
   select * into target_listing from public.listings where id=p_target_id and published_at is not null and status='available' and archived_at is null for share;
   if found and (target_listing.listing_channel='resale' or (target_listing.listing_channel='shop' and marketplace_private.public_shop_eligibility(target_listing.seller_id) is not null)) then
     owner_id:=target_listing.seller_id; title_text:=target_listing.title;
     snapshot:=jsonb_build_object('title',target_listing.title,'description',target_listing.description,'priceCents',target_listing.price_cents,'currency',target_listing.currency,'condition',target_listing.condition,'channel',target_listing.listing_channel);
     if p_photo_id is not null then
       if not exists(select 1 from public.listing_images where id=p_photo_id and listing_id=p_target_id and ready) then raise exception 'Invalid report photo.' using errcode='23514'; end if;
       snapshot:=snapshot||jsonb_build_object('photoUrl','/api/listing-media/'||p_photo_id::text);
     end if;
   end if;
 elsif p_target_kind='review' then
   select * into target_review from marketplace_private.reviews where id=p_target_id and moderation_status='visible' for share;
   if found then
     owner_id:=target_review.buyer_id; related_id:=target_review.seller_id;
     select display_name into title_text from public.profiles where id=owner_id;
     title_text:=coalesce(title_text,'UU member');
     snapshot:=jsonb_build_object('reviewerName',title_text,'subjectType',target_review.subject_type,'ratingUnits',target_review.rating_units,'comment',target_review.comment,'quickTags',target_review.quick_tags,'reviewedAt',target_review.reviewed_at);
     if p_photo_id is not null then
       if not exists(select 1 from marketplace_private.review_photo_sets s join marketplace_private.review_photos p on p.order_id=s.order_id where p.id=p_photo_id and p_target_id in(s.service_review_id,s.product_review_id)) then raise exception 'Invalid report photo.' using errcode='23514'; end if;
       snapshot:=snapshot||jsonb_build_object('photoUrl','/api/reviews/photos/'||p_photo_id::text||'?reviewId='||p_target_id::text);
     end if;
   end if;
 end if;
 if owner_id is null or owner_id=actor or title_text is null then raise exception 'Another publicly available item is required.' using errcode='23514'; end if;
 select * into prior from marketplace_private.content_reports where reporter_id=actor and target_kind=p_target_kind and target_id=p_target_id and status='pending';
 if found then return jsonb_build_object('reportId',prior.id,'outcome','already_pending'); end if;
 if (select count(*) from marketplace_private.content_reports where reporter_id=actor and created_at>=clock_timestamp()-interval '24 hours')>=5 then raise exception 'Report limit reached.' using errcode='P0001'; end if;
 insert into marketplace_private.content_reports(target_kind,target_id,target_owner_id,target_name,related_owner_id,reporter_id,action_id,reason,details,photo_id,evidence)
 values(p_target_kind,p_target_id,owner_id,title_text,related_id,actor,p_action_id,p_reason,normalized,p_photo_id,snapshot) returning * into prior;
 return jsonb_build_object('reportId',prior.id,'outcome','received');
end;$fn$;

create function public.marketplace_list_content_reports(p_status text default 'pending')
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare actor uuid:=auth.uid();
begin
  if actor is null or not coalesce(marketplace_private.is_verified_user(),false)
    or not exists(select 1 from marketplace_private.content_report_moderators where user_id=actor) then
    raise exception 'Report moderation permission required.' using errcode='42501';
  end if;
  if p_status is null or p_status not in ('pending','dismissed','upheld') then
    raise exception 'Invalid report status.' using errcode='23514';
  end if;
  return coalesce((select jsonb_agg(to_jsonb(q) order by case when p_status='pending' then q."createdAt" end asc, case when p_status<>'pending' then q."decidedAt" end desc,q.id) from (
    select r.id,r.target_id "targetId",r.target_kind "targetKind",r.target_name "targetName",r.photo_id "photoId",r.evidence,r.reason,r.details,r.status,r.created_at "createdAt",
      d.decision,d.note,d.decided_at "decidedAt"
    from marketplace_private.content_reports r left join marketplace_private.content_report_decisions d on d.report_id=r.id
    where r.status=p_status and r.reporter_id<>actor and r.target_owner_id<>actor and r.related_owner_id is distinct from actor
      and not exists(select 1 from public.shops s where r.target_kind='shop' and s.id=r.target_id and s.owner_id=actor)
      and not exists(select 1 from public.listings l where r.target_kind='product' and l.id=r.target_id and l.seller_id=actor)
      and not exists(select 1 from marketplace_private.reviews v where r.target_kind='review' and v.id=r.target_id and actor in(v.buyer_id,v.seller_id))
    order by case when p_status='pending' then r.created_at end asc,
      case when p_status<>'pending' then d.decided_at end desc,r.id limit 50
  ) q),'[]'::jsonb);
end;
$fn$;

create function public.marketplace_decide_content_report(p_report_id uuid,p_decision text,p_note text)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare actor uuid:=auth.uid(); target marketplace_private.content_reports; prior marketplace_private.content_report_decisions; note_text text:=regexp_replace(coalesce(p_note,''),'^[[:space:]]+|[[:space:]]+$','','g');
begin
  if actor is null or not coalesce(marketplace_private.is_verified_user(),false) then
    raise exception 'Report moderation permission required.' using errcode='42501';
  end if;
  -- Hold the explicit grant while recording a decision; revocation waits for this transaction.
  perform 1 from marketplace_private.content_report_moderators where user_id=actor for share;
  if not found then raise exception 'Report moderation permission required.' using errcode='42501'; end if;
  if p_report_id is null or p_decision is null or p_decision not in ('dismissed','upheld') or char_length(note_text) not between 1 and 1000 then
    raise exception 'A decision and note are required.' using errcode='23514';
  end if;
  select * into target from marketplace_private.content_reports where id=p_report_id for update;
  if not found or target.reporter_id=actor or target.target_owner_id=actor or target.related_owner_id=actor
    or exists(select 1 from public.shops s where target.target_kind='shop' and s.id=target.target_id and s.owner_id=actor)
    or exists(select 1 from public.listings l where target.target_kind='product' and l.id=target.target_id and l.seller_id=actor)
    or exists(select 1 from marketplace_private.reviews v where target.target_kind='review' and v.id=target.target_id and actor in(v.buyer_id,v.seller_id)) then
    raise exception 'Report unavailable for moderation.' using errcode='42501';
  end if;
  if target.status<>'pending' then
    select * into prior from marketplace_private.content_report_decisions where report_id=target.id;
    if found and prior.moderator_id=actor and prior.decision=p_decision and prior.note=note_text then
      return jsonb_build_object('reportId',target.id,'status',target.status);
    end if;
    raise exception 'Report already decided.' using errcode='23505';
  end if;
  insert into marketplace_private.content_report_decisions(report_id,moderator_id,decision,note) values(target.id,actor,p_decision,note_text);
  update marketplace_private.content_reports set status=p_decision where id=target.id;
  return jsonb_build_object('reportId',target.id,'status',p_decision);
end;
$fn$;
revoke all on function public.marketplace_submit_content_report(text,uuid,uuid,text,text,uuid),public.marketplace_list_content_reports(text),public.marketplace_decide_content_report(uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_submit_content_report(text,uuid,uuid,text,text,uuid),public.marketplace_list_content_reports(text),public.marketplace_decide_content_report(uuid,text,text) to authenticated;
notify pgrst,'reload schema';
commit;
