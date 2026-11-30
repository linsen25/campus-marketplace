begin;
-- Limit staging to one immutable product action and six slots per order.
create table marketplace_private.review_photo_upload_slots (
  order_id uuid not null references public.orders(id) on delete restrict,
  buyer_id uuid not null references public.profiles(id) on delete restrict,
  action_id uuid not null,
  slot integer not null check(slot between 1 and 6),
  stored_sha256 text not null check(stored_sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default clock_timestamp(),
  primary key(order_id,slot)
);
alter table marketplace_private.review_photo_upload_slots enable row level security;
revoke all on marketplace_private.review_photo_upload_slots from public,anon,authenticated,service_role;
create function public.marketplace_prepare_review_photo_upload(p_order_id uuid,p_subject_type text,p_action_id uuid,p_slot integer,p_stored_sha256 text)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_slot marketplace_private.review_photo_upload_slots; v_eligible jsonb;
begin
  if v_actor is null or not coalesce(marketplace_private.is_verified_user(),false) then raise exception 'Verified account required.' using errcode='42501'; end if;
  if p_order_id is null or p_subject_type is null or p_subject_type not in ('resale_product','shop_product') or p_action_id is null or p_slot is null or p_slot not between 1 and 6 or p_stored_sha256 is null or p_stored_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid photo reservation.' using errcode='23514'; end if;
  -- Serialize all reservations for the order; never acquire action locks here.
  perform 1 from public.orders where id=p_order_id and buyer_id=v_actor for update;
  if not found then raise exception 'Review photo upload not permitted.' using errcode='42501'; end if;
  v_eligible:=marketplace_private.review_eligibility_payload(p_order_id,p_subject_type,v_actor);
  if not coalesce((v_eligible->>'eligible')::boolean,false) then raise exception 'Review photo upload not permitted.' using errcode='42501'; end if;
  if exists(select 1 from marketplace_private.review_photo_upload_slots where order_id=p_order_id and (buyer_id<>v_actor or action_id<>p_action_id)) then
    raise exception 'Different photo command already reserved.' using errcode='23505'; end if;
  select * into v_slot from marketplace_private.review_photo_upload_slots where order_id=p_order_id and slot=p_slot;
  if found then
    if v_slot.stored_sha256 is distinct from p_stored_sha256 then raise exception 'Photo content conflict.' using errcode='23505'; end if;
    return true;
  end if;
  insert into marketplace_private.review_photo_upload_slots(order_id,buyer_id,action_id,slot,stored_sha256) values(p_order_id,v_actor,p_action_id,p_slot,p_stored_sha256);
  return true;
end;$$;
revoke all on function public.marketplace_prepare_review_photo_upload(uuid,text,uuid,integer,text) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_prepare_review_photo_upload(uuid,text,uuid,integer,text) to authenticated;

-- Review-scoped opaque links; one bounded batch instead of N individual RPCs.
create function public.marketplace_get_review_photo_urls(p_review_ids uuid[])
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if p_review_ids is null or cardinality(p_review_ids)>50 then raise exception 'Invalid review photo page.' using errcode='23514'; end if;
  return coalesce((select jsonb_object_agg(q.id::text,coalesce((
    select jsonb_agg('/api/reviews/photos/'||p.id::text||'?reviewId='||r.id::text order by p.slot)
    from marketplace_private.reviews r join marketplace_private.review_photo_sets s on r.id in(s.service_review_id,s.product_review_id)
    join marketplace_private.review_photos p on p.order_id=s.order_id
    where r.id=q.id and r.moderation_status='visible'
  ),'[]'::jsonb)) from (select distinct id from unnest(p_review_ids) as u(id) where id is not null) q),'{}'::jsonb);
end;$$;
revoke all on function public.marketplace_get_review_photo_urls(uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_get_review_photo_urls(uuid[]) to anon,authenticated;

-- Only the trusted image proxy receives a path, and only for a visible review.
create function public.marketplace_get_review_photo_path(p_review_id uuid,p_photo_id uuid)
returns text language sql stable security definer set search_path='' as $$
  select p.object_path from marketplace_private.reviews r
  join marketplace_private.review_photo_sets s on r.id in(s.service_review_id,s.product_review_id)
  join marketplace_private.review_photos p on p.order_id=s.order_id
  where r.id=p_review_id and p.id=p_photo_id and r.moderation_status='visible';
$$;
revoke all on function public.marketplace_get_review_photo_path(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_get_review_photo_path(uuid,uuid) to service_role;
notify pgrst,'reload schema';
commit;
