begin;
-- Exact reviewed baseline guard, before any DDL.
do $guard$
declare r record;
begin
  for r in select * from (values
    ('public.marketplace_submit_order_review(uuid,text,integer,text,jsonb,uuid)','b66af5208b08e6a592e962e9ce8cac46'),
    ('public.marketplace_submit_order_review_pair(uuid,jsonb,jsonb)','b56b91a33bde99144ef5413ea3975dab'),
    ('public.marketplace_submit_order_review_with_photos(uuid,jsonb,jsonb,integer)','aae4c4b30cf3aef00b2df699f3abfa53'),
    ('public.marketplace_prepare_review_photo_upload(uuid,text,uuid,integer,text)','e92b4ee3559f0c1d508fa4dbe1e846be'),
    ('public.marketplace_commit_review_photo_upload(uuid,uuid,integer,text)','ce72ed837e467e7a59ba724b675dc701'),
    ('public.marketplace_cancel_review_photo_upload(uuid,uuid)','9ad0d8a809ae5ac69b46efea87dc1f6c'),
    ('public.marketplace_claim_review_photo_cleanup(integer,uuid)','9827e82a8afec5b42dbda0b57de60b20'),
    ('public.marketplace_finish_review_photo_cleanup(uuid,uuid,integer,uuid)','30dc9ca7079ec00b6f1f6ec5fff1f3d2'),
    ('marketplace_private.review_eligibility_payload(uuid,text,uuid)','7c4eeb2b202d6082f8da91db146cc776'),
    ('public.marketplace_get_review_photo_urls(uuid[])','e32279ee4d46161d45fd21f4fce97592'),
    ('public.marketplace_get_review_photo_path(uuid,uuid)','f4ba74b5a5ca371565d01b550348cb2a'),
    ('public.marketplace_get_review_photo_ids(uuid)','2cb893b8a9d19e4e5475f10fb0a100cb')
  ) as expected(signature,body_md5) loop
    if not exists(select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure(r.signature)
      and pg_catalog.md5(p.prosrc)=r.body_md5 and p.prosecdef and p.proconfig=array['search_path=""']) then
      raise exception 'Review baseline changed: %',r.signature;
    end if;
  end loop;
  if not (select count(*)=7 and bool_and(c.relrowsecurity) from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid=c.relnamespace
    where n.nspname='marketplace_private' and c.relname in ('reviews','review_commands','review_photo_sets','review_photos','review_photo_upload_batches','review_photo_upload_slots','review_photo_cleanup_queue')) then
    raise exception 'Review RLS baseline changed';
  end if;
end;
$guard$;
-- A legacy partially rated order may submit its missing product review and photos
-- atomically. Existing service ratings and commands are not re-submitted or edited.
create function public.marketplace_submit_remaining_product_review_with_photos(
  p_order_id uuid,p_product jsonb,p_photo_count integer
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_actor uuid:=auth.uid();v_result jsonb;v_set marketplace_private.review_photo_sets;
  v_batch marketplace_private.review_photo_upload_batches;v_product_action uuid;
  v_service_id uuid;v_product_id uuid;v_slot integer;v_path text;v_product_type text:=p_product->>'subjectType';
begin
  if v_actor is null or not coalesce(marketplace_private.is_verified_user(),false) then raise exception 'Verified account required.' using errcode='42501'; end if;
  if p_order_id is null or p_photo_count is null or p_photo_count not between 1 and 6 then raise exception 'Choose one to six review photos.' using errcode='23514'; end if;
  if jsonb_typeof(p_product) is distinct from 'object' or v_product_type is null
     or v_product_type not in ('resale_product','shop_product')
     or jsonb_typeof(p_product->'ratingUnits') is distinct from 'number' then
    raise exception 'Invalid remaining product review.' using errcode='23514';
  end if;
  v_product_action:=(p_product->>'actionId')::uuid;
  -- Reuse single-subject authority and its action-before-order lock ordering.
  -- Failure to find the existing service review rolls back the product write.
  v_result:=public.marketplace_submit_order_review(p_order_id,v_product_type,
    (p_product->>'ratingUnits')::integer,p_product->>'comment',p_product->'quickTags',v_product_action);
  perform 1 from public.orders where id=p_order_id and buyer_id=v_actor for update;
  if not found then raise exception 'Review not permitted.' using errcode='42501'; end if;
  v_product_id:=(v_result->>'reviewId')::uuid;
  select r.id into v_service_id from marketplace_private.reviews r
    where r.order_id=p_order_id and r.buyer_id=v_actor
      and r.subject_type=case v_product_type when 'shop_product' then 'shop' else 'resale_seller' end;
  if not found then raise exception 'Existing service review required.' using errcode='23514'; end if;
  select * into v_set from marketplace_private.review_photo_sets where order_id=p_order_id for update;
  if found then
    if v_set.buyer_id is distinct from v_actor or v_set.service_review_id is distinct from v_service_id
       or v_set.product_review_id is distinct from v_product_id or v_set.product_action_id is distinct from v_product_action
       or v_set.photo_count is distinct from p_photo_count then raise exception 'Review photo command conflict.' using errcode='23505'; end if;
    return v_result;
  end if;
  if coalesce((v_result->>'idempotent')::boolean,false) then
    raise exception 'Previously submitted reviews cannot acquire a new photo set.' using errcode='23505';
  end if;
  select * into v_batch from marketplace_private.review_photo_upload_batches where order_id=p_order_id for update;
  if not found or v_batch.buyer_id is distinct from v_actor or v_batch.action_id is distinct from v_product_action or v_batch.state<>'active' then
    raise exception 'Review photo upload is not active.' using errcode='23505';
  end if;
  if (select count(*) from marketplace_private.review_photo_upload_slots s
      where s.order_id=p_order_id and s.action_id=v_product_action and s.state='uploaded')<>p_photo_count then
    raise exception 'Review photo upload incomplete.' using errcode='23514';
  end if;
  insert into marketplace_private.review_photo_sets(order_id,buyer_id,service_review_id,product_review_id,product_action_id,photo_count)
    values(p_order_id,v_actor,v_service_id,v_product_id,v_product_action,p_photo_count);
  for v_slot in 1..p_photo_count loop
    v_path:=v_actor::text||'/'||p_order_id::text||'/'||v_product_action::text||'/'||v_slot::text||'.webp';
    if not exists(select 1 from marketplace_private.review_photo_upload_slots s where s.order_id=p_order_id and s.action_id=v_product_action and s.slot=v_slot and s.state='uploaded')
       or not exists(select 1 from storage.objects o where o.bucket_id='review-photos' and o.name=v_path) then
      raise exception 'Review photo upload incomplete.' using errcode='23514';
    end if;
    insert into marketplace_private.review_photos(order_id,slot,object_path) values(p_order_id,v_slot,v_path);
  end loop;
  update marketplace_private.review_photo_upload_batches set state='submitted',submitted_at=clock_timestamp(),updated_at=clock_timestamp() where order_id=p_order_id;
  return v_result;
end;$$;
revoke all on function public.marketplace_submit_remaining_product_review_with_photos(uuid,jsonb,integer) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_submit_remaining_product_review_with_photos(uuid,jsonb,integer) to authenticated;

-- A cancelled action is immutable; a different submitted action must not
-- prevent deletion of cancelled objects at their distinct action-qualified paths.
create or replace function public.marketplace_claim_review_photo_cleanup(p_limit integer,p_lease uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_claimed jsonb;
begin
  if (auth.jwt()->>'role') is distinct from 'service_role' or p_lease is null
     or p_limit is null or p_limit not between 1 and 100 then
    raise exception 'Trusted cleanup worker required.' using errcode='42501';
  end if;
  with candidates as (
      select q.order_id,q.action_id,q.slot from marketplace_private.review_photo_cleanup_queue q
       where (q.state='pending' or (q.state='deleting' and q.lease_expires_at<=clock_timestamp()))
         and q.not_before<=clock_timestamp()
         and not exists(select 1 from marketplace_private.review_photo_sets s where s.order_id=q.order_id and s.product_action_id=q.action_id)
       order by q.not_before,q.created_at for update skip locked limit p_limit
    ), claimed as (
      update marketplace_private.review_photo_cleanup_queue q
         set state='deleting',lease_id=p_lease,lease_expires_at=clock_timestamp()+interval '5 minutes'
       from candidates c where (q.order_id,q.action_id,q.slot)=(c.order_id,c.action_id,c.slot)
       returning q.order_id,q.action_id,q.slot,q.object_path
    )
  select coalesce(jsonb_agg(jsonb_build_object('orderId',order_id,'actionId',action_id,'slot',slot,'path',object_path)), '[]'::jsonb)
    into v_claimed
    from claimed;
  return v_claimed;
end;$$;

create or replace function public.marketplace_finish_review_photo_cleanup(
  p_order_id uuid,p_action_id uuid,p_slot integer,p_lease uuid
) returns void language plpgsql security definer set search_path='' as $$
begin
  if (auth.jwt()->>'role') is distinct from 'service_role' or p_lease is null then
    raise exception 'Trusted cleanup worker required.' using errcode='42501';
  end if;
  delete from marketplace_private.review_photo_cleanup_queue q
   where q.order_id=p_order_id and q.action_id=p_action_id and q.slot=p_slot
     and q.state='deleting' and q.lease_id=p_lease
     and q.lease_expires_at>clock_timestamp()
     and not exists(select 1 from marketplace_private.review_photo_sets s where s.order_id=q.order_id and s.product_action_id=q.action_id);
  if not found then raise exception 'Review photo cleanup lease changed.' using errcode='23505'; end if;
end;$$;
notify pgrst,'reload schema';
commit;
