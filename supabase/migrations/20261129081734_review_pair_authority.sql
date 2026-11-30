begin;

-- Expand the existing authority tables; do not rewrite historical migrations.
alter table marketplace_private.reviews drop constraint reviews_subject_type_check;
alter table marketplace_private.reviews add constraint reviews_subject_type_check check (subject_type in ('resale_seller','shop','shop_product','resale_product'));
alter table marketplace_private.review_commands drop constraint review_commands_subject_type_check;
alter table marketplace_private.review_commands add constraint review_commands_subject_type_check check (subject_type in ('resale_seller','shop','shop_product','resale_product'));
alter table marketplace_private.reviews drop constraint reviews_subject_shape;
alter table marketplace_private.reviews add constraint reviews_subject_shape check (
  (subject_type='resale_seller' and shop_id is null and listing_id is null)
  or (subject_type='resale_product' and shop_id is null and listing_id is not null)
  or (subject_type='shop' and shop_id is not null and listing_id is null)
  or (subject_type='shop_product' and shop_id is not null and listing_id is not null)
);

create or replace function marketplace_private.review_eligibility_payload(
  p_order_id uuid,
  p_subject_type text,
  p_actor uuid
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_order public.orders;
  v_completed_at timestamptz;
  v_shop_id uuid;
  v_listing public.listings;
  v_reason text;
begin
  if p_actor is null or not coalesce(marketplace_private.is_verified_user(),false) then
    return jsonb_build_object('eligible',false,'reason','verified_account_required','expiresAt',null,'alreadyReviewed',false);
  end if;
  if p_subject_type not in ('resale_seller','shop','shop_product','resale_product') then
    return jsonb_build_object('eligible',false,'reason','invalid_subject','expiresAt',null,'alreadyReviewed',false);
  end if;

  select * into v_order from public.orders where id=p_order_id;
  if not found then
    return jsonb_build_object('eligible',false,'reason','order_not_found','expiresAt',null,'alreadyReviewed',false);
  end if;
  if v_order.buyer_id is distinct from p_actor then
    return jsonb_build_object('eligible',false,'reason','buyer_required','expiresAt',null,'alreadyReviewed',false);
  end if;
  if v_order.buyer_id is null or v_order.seller_id is null or v_order.buyer_id=v_order.seller_id then
    return jsonb_build_object('eligible',false,'reason','invalid_order_participants','expiresAt',null,'alreadyReviewed',false);
  end if;
  if v_order.lifecycle_status<>'completed' then
    return jsonb_build_object('eligible',false,'reason','order_not_completed','expiresAt',null,'alreadyReviewed',false);
  end if;
  select min(e.created_at) into v_completed_at
    from public.transaction_events e
   where e.order_id=v_order.id and e.event_type='order_completed';
  if v_completed_at is null then
    return jsonb_build_object('eligible',false,'reason','completed_event_required','expiresAt',null,'alreadyReviewed',false);
  end if;
  if v_order.payment_status='refunded' then
    return jsonb_build_object('eligible',false,'reason','order_refunded','expiresAt',v_completed_at + interval '14 days','alreadyReviewed',false);
  end if;
  if exists(select 1 from marketplace_private.external_exchanges x where x.order_id=v_order.id and x.disputed_at is not null)
     or exists(select 1 from marketplace_private.protection_cases c where c.order_id=v_order.id and c.state in ('awaiting_seller','disputed')) then
    return jsonb_build_object('eligible',false,'reason','order_disputed','expiresAt',v_completed_at + interval '14 days','alreadyReviewed',false);
  end if;
  if exists(select 1 from marketplace_private.reviews r where r.order_id=v_order.id and r.subject_type=p_subject_type) then
    return jsonb_build_object('eligible',false,'reason','already_reviewed','expiresAt',v_completed_at + interval '14 days','alreadyReviewed',true);
  end if;
  if clock_timestamp()>v_completed_at + interval '14 days' then
    return jsonb_build_object('eligible',false,'reason','review_window_expired','expiresAt',v_completed_at + interval '14 days','alreadyReviewed',false);
  end if;

  select * into v_listing from public.listings
    where id=v_order.listing_id and seller_id=v_order.seller_id;
  if not found then
    return jsonb_build_object('eligible',false,'reason','order_subject_unavailable','expiresAt',v_completed_at + interval '14 days','alreadyReviewed',false);
  end if;
  if v_listing.listing_channel='resale' and p_subject_type in ('resale_seller','resale_product') then
    return jsonb_build_object('eligible',true,'reason',null,'expiresAt',v_completed_at + interval '14 days','alreadyReviewed',false,
      'sellerId',v_order.seller_id,'shopId',null,'listingId',case when p_subject_type='resale_product' then v_order.listing_id else null end,'completedAt',v_completed_at);
  end if;
  if v_listing.listing_channel='shop' and p_subject_type in ('shop','shop_product') then
    select s.id into v_shop_id from public.shops s where s.owner_id=v_order.seller_id;
    if v_shop_id is null then
      return jsonb_build_object('eligible',false,'reason','order_subject_unavailable','expiresAt',v_completed_at + interval '14 days','alreadyReviewed',false);
    end if;
    return jsonb_build_object('eligible',true,'reason',null,'expiresAt',v_completed_at + interval '14 days','alreadyReviewed',false,
      'sellerId',v_order.seller_id,'shopId',v_shop_id,
      'listingId',case when p_subject_type='shop_product' then v_order.listing_id else null end,
      'completedAt',v_completed_at);
  end if;
  return jsonb_build_object('eligible',false,'reason','subject_not_available_for_order','expiresAt',v_completed_at + interval '14 days','alreadyReviewed',false);
end;$$;

create or replace function public.marketplace_submit_order_review(
  p_order_id uuid,
  p_subject_type text,
  p_rating_units integer,
  p_comment text,
  p_quick_tags jsonb,
  p_action_id uuid
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_actor uuid:=auth.uid();
  v_existing marketplace_private.review_commands;
  v_eligibility jsonb;
  v_review marketplace_private.reviews;
  v_comment text:=nullif(btrim(coalesce(p_comment,'')), '');
begin
  if v_actor is null or not coalesce(marketplace_private.is_verified_user(), false) then
    raise exception 'Verified account required.' using errcode='42501';
  end if;
  if p_action_id is null or p_order_id is null or p_subject_type is null or p_subject_type not in ('resale_seller','shop','shop_product','resale_product')
     or p_rating_units is null or p_rating_units not between 1 and 10 or p_quick_tags is null
     or jsonb_typeof(p_quick_tags) <> 'array' or jsonb_array_length(p_quick_tags) > 8
     or (v_comment is not null and char_length(v_comment) > 200)
     or exists(select 1 from jsonb_array_elements(p_quick_tags) value where jsonb_typeof(value) <> 'string' or char_length(btrim(value #>> '{}')) not between 1 and 64) then
    raise exception 'Invalid review submission.' using errcode='23514';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_actor::text || ':' || p_action_id::text, 0));
  select * into v_existing from marketplace_private.review_commands
    where actor_id=v_actor and action_id=p_action_id;
  if found then
    if v_existing.order_id is distinct from p_order_id
       or v_existing.subject_type is distinct from p_subject_type
       or v_existing.rating_units is distinct from p_rating_units
       or v_existing.comment is distinct from v_comment
       or v_existing.quick_tags is distinct from p_quick_tags then
      raise exception 'Action ID was already used with different review data.' using errcode='23505';
    end if;
    select * into v_review from marketplace_private.reviews where id=v_existing.review_id;
    return jsonb_build_object('reviewId',v_review.id,'orderId',v_review.order_id,'subjectType',v_review.subject_type,'reviewedAt',v_review.reviewed_at,'idempotent',true);
  end if;

  perform 1 from public.orders where id=p_order_id for update;
  v_eligibility:=marketplace_private.review_eligibility_payload(p_order_id,p_subject_type,v_actor);
  if not coalesce((v_eligibility->>'eligible')::boolean,false) then
    if v_eligibility->>'reason'='already_reviewed' then
      raise exception 'Review was already submitted.' using errcode='23505';
    end if;
    raise exception 'Review is not eligible: %',coalesce(v_eligibility->>'reason','unknown') using errcode='23514';
  end if;

  insert into marketplace_private.reviews(order_id,buyer_id,seller_id,subject_type,shop_id,listing_id,rating_units,comment,quick_tags,completed_at_snapshot)
  values(p_order_id,v_actor,(v_eligibility->>'sellerId')::uuid,p_subject_type,
    nullif(v_eligibility->>'shopId','')::uuid,nullif(v_eligibility->>'listingId','')::uuid,
    p_rating_units,v_comment,p_quick_tags,(v_eligibility->>'completedAt')::timestamptz)
  returning * into v_review;
  insert into marketplace_private.review_commands(actor_id,action_id,order_id,subject_type,rating_units,comment,quick_tags,review_id)
  values(v_actor,p_action_id,p_order_id,p_subject_type,p_rating_units,v_comment,p_quick_tags,v_review.id);
  return jsonb_build_object('reviewId',v_review.id,'orderId',v_review.order_id,'subjectType',v_review.subject_type,'reviewedAt',v_review.reviewed_at,'idempotent',false);
exception when unique_violation then
  raise exception 'Review was already submitted.' using errcode='23505';
end;
$$;

create or replace function marketplace_private.review_reply_allowed(
  p_review marketplace_private.reviews,
  p_actor uuid
) returns boolean language sql stable security definer set search_path='' as $$
  select p_actor is not null
    and p_review.seller_id=p_actor
    and (
      p_review.subject_type in ('resale_seller','resale_product')
      or exists(select 1 from public.shops s where s.id=p_review.shop_id and s.owner_id=p_actor)
    );
$$;

create or replace function public.marketplace_get_public_reviews(
  p_subject_type text,p_subject_id uuid,p_limit integer default 10,
  p_before timestamptz default null,p_before_id uuid default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_limit integer:=greatest(1,least(coalesce(p_limit,10),50));
begin
  if p_subject_type not in ('resale_seller','shop','shop_product','resale_product') or p_subject_id is null then
    raise exception 'Invalid review subject.' using errcode='23514';
  end if;
  return coalesce((
    select jsonb_agg(row_payload order by reviewed_at desc,review_id desc)
    from (
      select r.reviewed_at,r.id review_id,jsonb_build_object(
        'reviewId',r.id,'subjectType',r.subject_type,'ratingUnits',r.rating_units,
        'comment',r.comment,'quickTags',r.quick_tags,'reviewedAt',r.reviewed_at,
        'reviewerName',coalesce(p.display_name,'UU member'),
        'reply',case when rr.id is null then null else jsonb_build_object('reply',rr.reply,'repliedAt',rr.replied_at) end
      ) row_payload
      from marketplace_private.reviews r
      join public.profiles p on p.id=r.buyer_id
      left join marketplace_private.review_replies rr on rr.review_id=r.id
      where r.moderation_status='visible'
        and ((p_subject_type='resale_seller' and r.subject_type='resale_seller' and r.seller_id=p_subject_id)
          or (p_subject_type='shop' and r.subject_type='shop' and r.shop_id=p_subject_id)
          or (p_subject_type in ('shop_product','resale_product') and r.subject_type=p_subject_type and r.listing_id=p_subject_id))
        and (p_before is null or (r.reviewed_at,r.id)<(p_before,coalesce(p_before_id,'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
      order by r.reviewed_at desc,r.id desc limit v_limit
    ) page
  ),'[]'::jsonb);
end;
$$;

create or replace function public.marketplace_get_review_summary(p_subject_type text,p_subject_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare units numeric; total integer;
begin
  if p_subject_type not in ('resale_seller','shop','shop_product','resale_product') or p_subject_id is null then
    raise exception 'Invalid review subject.' using errcode='23514';
  end if;
  select avg(r.rating_units),count(*) into units,total from marketplace_private.reviews r
  where r.moderation_status='visible' and (
    (p_subject_type='resale_seller' and r.subject_type='resale_seller' and r.seller_id=p_subject_id)
    or (p_subject_type='shop' and r.subject_type='shop' and r.shop_id=p_subject_id)
    or (p_subject_type in ('shop_product','resale_product') and r.subject_type=p_subject_type and r.listing_id=p_subject_id)
  );
  return jsonb_build_object('subjectType',p_subject_type,'subjectId',p_subject_id,
    'reviewCount',coalesce(total,0),'averageRating',case when total=0 then null else round(units/2.0,1) end);
end;
$$;

-- Reuse the single-subject authority twice in one transaction. A failure
-- in either call rolls back both. Stable distinct action IDs support retries.
create function public.marketplace_submit_order_review_pair(
  p_order_id uuid, p_service jsonb, p_product jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_service jsonb;
  v_product jsonb;
  v_service_type text := p_service->>'subjectType';
  v_product_type text := p_product->>'subjectType';
  v_service_action uuid;
  v_product_action uuid;
begin
  if auth.uid() is null or not coalesce(marketplace_private.is_verified_user(),false) then
    raise exception 'Verified account required.' using errcode='42501';
  end if;
  if p_order_id is null or jsonb_typeof(p_service) is distinct from 'object'
     or jsonb_typeof(p_product) is distinct from 'object'
     or not coalesce((v_service_type='resale_seller' and v_product_type='resale_product')
       or (v_service_type='shop' and v_product_type='shop_product'),false)
     or jsonb_typeof(p_service->'ratingUnits') is distinct from 'number'
     or jsonb_typeof(p_product->'ratingUnits') is distinct from 'number' then
    raise exception 'Invalid review pair.' using errcode='23514';
  end if;
  v_service_action := (p_service->>'actionId')::uuid;
  v_product_action := (p_product->>'actionId')::uuid;
  if v_service_action is null or v_product_action is null or v_service_action=v_product_action then
    raise exception 'Distinct action IDs required.' using errcode='23514';
  end if;
  -- Pre-acquire action locks in deterministic order, before the single-call
  -- order lock, to remain compatible with the existing single-subject RPC.
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||':'||least(v_service_action,v_product_action)::text,0));
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||':'||greatest(v_service_action,v_product_action)::text,0));
  v_service := public.marketplace_submit_order_review(p_order_id,v_service_type,
    (p_service->>'ratingUnits')::integer,p_service->>'comment',p_service->'quickTags',v_service_action);
  v_product := public.marketplace_submit_order_review(p_order_id,v_product_type,
    (p_product->>'ratingUnits')::integer,p_product->>'comment',p_product->'quickTags',v_product_action);
  return jsonb_build_array(v_service,v_product);
end;$$;
revoke all on function public.marketplace_submit_order_review_pair(uuid,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_submit_order_review_pair(uuid,jsonb,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
