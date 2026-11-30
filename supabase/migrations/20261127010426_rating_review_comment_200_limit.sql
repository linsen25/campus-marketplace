begin;

-- Preserve any historical 201–500 character reviews while enforcing the new
-- buyer-review maximum for all future writes.
alter table marketplace_private.reviews
  add constraint reviews_comment_200_check
  check (comment is null or char_length(comment) between 1 and 200) not valid;

alter table marketplace_private.review_commands
  add constraint review_commands_comment_200_check
  check (comment is null or char_length(comment) between 1 and 200) not valid;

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
  if p_action_id is null or p_order_id is null or p_subject_type not in ('resale_seller','shop','shop_product')
     or p_rating_units not between 1 and 10 or p_quick_tags is null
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

revoke all on function public.marketplace_submit_order_review(uuid,text,integer,text,jsonb,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.marketplace_submit_order_review(uuid,text,integer,text,jsonb,uuid)
  to authenticated;
notify pgrst, 'reload schema';

commit;
