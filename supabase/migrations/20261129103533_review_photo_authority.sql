begin;
-- Private storage; only trusted server-side image service may upload objects.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('review-photos','review-photos',false,3145728,array['image/webp']);
create policy review_photos_no_direct_client_access on storage.objects as restrictive
for all to anon,authenticated using(bucket_id<>'review-photos') with check(bucket_id<>'review-photos');

create table marketplace_private.review_photo_sets (
  order_id uuid primary key references public.orders(id) on delete restrict,
  buyer_id uuid not null references public.profiles(id) on delete restrict,
  service_review_id uuid not null unique references marketplace_private.reviews(id) on delete restrict,
  product_review_id uuid not null unique references marketplace_private.reviews(id) on delete restrict,
  product_action_id uuid not null,
  photo_count integer not null check(photo_count between 0 and 6),
  created_at timestamptz not null default clock_timestamp()
);
create table marketplace_private.review_photos (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references marketplace_private.review_photo_sets(order_id) on delete restrict,
  slot integer not null check(slot between 1 and 6),
  object_path text not null unique,
  unique(order_id,slot)
);
alter table marketplace_private.review_photo_sets enable row level security;
alter table marketplace_private.review_photos enable row level security;
revoke all on marketplace_private.review_photo_sets,marketplace_private.review_photos from public,anon,authenticated,service_role;

-- Storage objects are staged at buyer/order/product-action/slot.webp by the
-- future trusted server upload endpoint. No client-supplied path is accepted.
-- Both review rows and the manifest are committed (or rolled back) together.
create function public.marketplace_submit_order_review_with_photos(
  p_order_id uuid,p_service jsonb,p_product jsonb,p_photo_count integer
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_actor uuid:=auth.uid();
  v_result jsonb;
  v_set marketplace_private.review_photo_sets;
  v_product_action uuid;
  v_service_id uuid;
  v_product_id uuid;
  v_slot integer;
  v_path text;
begin
  if v_actor is null or not coalesce(marketplace_private.is_verified_user(),false) then
    raise exception 'Verified account required.' using errcode='42501';
  end if;
  if p_order_id is null or p_photo_count is null or p_photo_count not between 0 and 6 then
    raise exception 'Choose zero to six review photos.' using errcode='23514';
  end if;
  -- The pair function acquires deterministic action locks and the order lock.
  -- Do not acquire the order lock before it: preserve existing lock order.
  v_result:=public.marketplace_submit_order_review_pair(p_order_id,p_service,p_product);
  v_product_action:=(p_product->>'actionId')::uuid;
  v_service_id:=(v_result->0->>'reviewId')::uuid;
  v_product_id:=(v_result->1->>'reviewId')::uuid;
  -- A replay of a completed command must preserve the exact photo set.
  select * into v_set from marketplace_private.review_photo_sets where order_id=p_order_id for update;
  if found then
    if v_set.buyer_id is distinct from v_actor or v_set.service_review_id is distinct from v_service_id
       or v_set.product_review_id is distinct from v_product_id or v_set.product_action_id is distinct from v_product_action
       or v_set.photo_count is distinct from p_photo_count then
      raise exception 'Review photo command conflict.' using errcode='23505';
    end if;
    return v_result;
  end if;
  if coalesce((v_result->0->>'idempotent')::boolean,false) or coalesce((v_result->1->>'idempotent')::boolean,false) then
    raise exception 'Previously submitted reviews cannot acquire a new photo set.' using errcode='23505';
  end if;
  insert into marketplace_private.review_photo_sets(order_id,buyer_id,service_review_id,product_review_id,product_action_id,photo_count)
    values(p_order_id,v_actor,v_service_id,v_product_id,v_product_action,p_photo_count);
  for v_slot in 1..p_photo_count loop
    v_path:=v_actor::text||'/'||p_order_id::text||'/'||v_product_action::text||'/'||v_slot::text||'.webp';
    perform 1 from storage.objects o where o.bucket_id='review-photos' and o.name=v_path for share;
    if not found then raise exception 'Review photo upload incomplete.' using errcode='23514'; end if;
    insert into marketplace_private.review_photos(order_id,slot,object_path) values(p_order_id,v_slot,v_path);
  end loop;
  return v_result;
end;$$;
revoke all on function public.marketplace_submit_order_review_with_photos(uuid,jsonb,jsonb,integer) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_submit_order_review_with_photos(uuid,jsonb,jsonb,integer) to authenticated;

-- Public projection exposes opaque IDs, never private Storage paths.
create function public.marketplace_get_review_photo_ids(p_review_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'slot',p.slot) order by p.slot),'[]'::jsonb)
  from marketplace_private.reviews r
  join marketplace_private.review_photo_sets s on r.id in (s.service_review_id,s.product_review_id)
  join marketplace_private.review_photos p on p.order_id=s.order_id
  where r.id=p_review_id and r.moderation_status='visible';
$$;
revoke all on function public.marketplace_get_review_photo_ids(uuid) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_get_review_photo_ids(uuid) to anon,authenticated;
notify pgrst,'reload schema';
commit;
