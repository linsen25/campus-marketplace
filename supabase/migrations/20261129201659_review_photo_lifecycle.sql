begin;

-- Staging is deliberately separate from the immutable submitted manifest.
-- A batch has one current action; older cancelled actions remain auditable and
-- their paths are queued for controlled server-side deletion.
create table marketplace_private.review_photo_upload_batches (
  order_id uuid primary key references public.orders(id) on delete restrict,
  buyer_id uuid not null references public.profiles(id) on delete restrict,
  action_id uuid not null,
  state text not null check (state in ('active','cancelled','submitted')),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  cancelled_at timestamptz,
  submitted_at timestamptz
);

alter table marketplace_private.review_photo_upload_slots
  add column state text not null default 'prepared'
    check (state in ('prepared','uploaded','cancelled')),
  add column uploaded_at timestamptz;
alter table marketplace_private.review_photo_upload_slots
  drop constraint review_photo_upload_slots_pkey;
alter table marketplace_private.review_photo_upload_slots
  add primary key (order_id,action_id,slot);

create table marketplace_private.review_photo_cleanup_queue (
  order_id uuid not null references public.orders(id) on delete restrict,
  buyer_id uuid not null references public.profiles(id) on delete restrict,
  action_id uuid not null,
  slot integer not null check (slot between 1 and 6),
  object_path text not null unique,
  not_before timestamptz not null,
  state text not null default 'pending' check (state in ('pending','deleting')),
  lease_id uuid,
  lease_expires_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  primary key (order_id,action_id,slot)
);
create index review_photo_cleanup_pending_idx
  on marketplace_private.review_photo_cleanup_queue(not_before,created_at)
  where state='pending';

-- The prior transport was not enabled in production. This compatibility
-- backfill makes any staged legacy rows safe: completed manifests are frozen;
-- unsubmitted rows retain their original active action.
insert into marketplace_private.review_photo_upload_batches(
  order_id,buyer_id,action_id,state,created_at,updated_at,submitted_at
)
select s.order_id,s.buyer_id,s.action_id,
  case when exists(select 1 from marketplace_private.review_photo_sets f where f.order_id=s.order_id)
    then 'submitted' else 'active' end,
  min(s.created_at),clock_timestamp(),
  case when exists(select 1 from marketplace_private.review_photo_sets f where f.order_id=s.order_id)
    then clock_timestamp() else null end
from marketplace_private.review_photo_upload_slots s
group by s.order_id,s.buyer_id,s.action_id
on conflict (order_id) do nothing;
update marketplace_private.review_photo_upload_slots s
set state='uploaded',uploaded_at=coalesce(s.uploaded_at,clock_timestamp())
where exists(select 1 from marketplace_private.review_photo_sets f where f.order_id=s.order_id);

alter table marketplace_private.review_photo_upload_batches enable row level security;
alter table marketplace_private.review_photo_cleanup_queue enable row level security;
revoke all on marketplace_private.review_photo_upload_batches,
  marketplace_private.review_photo_cleanup_queue,
  marketplace_private.review_photo_upload_slots
  from public,anon,authenticated,service_role;

create or replace function public.marketplace_prepare_review_photo_upload(
  p_order_id uuid,p_subject_type text,p_action_id uuid,p_slot integer,p_stored_sha256 text
) returns boolean language plpgsql security definer set search_path='' as $$
declare
  v_actor uuid:=auth.uid();
  v_batch marketplace_private.review_photo_upload_batches;
  v_slot marketplace_private.review_photo_upload_slots;
  v_eligible jsonb;
begin
  if v_actor is null or not coalesce(marketplace_private.is_verified_user(),false) then
    raise exception 'Verified account required.' using errcode='42501';
  end if;
  if p_order_id is null or p_subject_type not in ('resale_product','shop_product')
     or p_action_id is null or p_slot not between 1 and 6
     or p_stored_sha256 is null or p_stored_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid photo reservation.' using errcode='23514';
  end if;
  -- Order lock first for every buyer lifecycle operation; submission reaches
  -- this same lock through the existing pair authority before it locks a batch.
  perform 1 from public.orders where id=p_order_id and buyer_id=v_actor for update;
  if not found then raise exception 'Review photo upload not permitted.' using errcode='42501'; end if;
  v_eligible:=marketplace_private.review_eligibility_payload(p_order_id,p_subject_type,v_actor);
  if not coalesce((v_eligible->>'eligible')::boolean,false) then
    raise exception 'Review photo upload not permitted.' using errcode='42501';
  end if;
  select * into v_batch from marketplace_private.review_photo_upload_batches where order_id=p_order_id for update;
  if not found then
    insert into marketplace_private.review_photo_upload_batches(order_id,buyer_id,action_id,state)
      values(p_order_id,v_actor,p_action_id,'active') returning * into v_batch;
  elsif v_batch.buyer_id is distinct from v_actor then
    raise exception 'Review photo upload not permitted.' using errcode='42501';
  elsif v_batch.state='submitted' then
    raise exception 'Submitted review photos are immutable.' using errcode='23505';
  elsif v_batch.state='active' and v_batch.action_id is distinct from p_action_id then
    raise exception 'Different photo command already reserved.' using errcode='23505';
  elsif v_batch.state='cancelled' then
    if v_batch.action_id=p_action_id then
      raise exception 'Cancelled photo command cannot be resumed.' using errcode='23505';
    end if;
    update marketplace_private.review_photo_upload_batches
      set action_id=p_action_id,state='active',updated_at=clock_timestamp(),cancelled_at=null
      where order_id=p_order_id returning * into v_batch;
  end if;
  select * into v_slot from marketplace_private.review_photo_upload_slots
    where order_id=p_order_id and action_id=p_action_id and slot=p_slot for update;
  if found then
    if v_slot.state='cancelled' or v_slot.stored_sha256 is distinct from p_stored_sha256 then
      raise exception 'Photo content conflict.' using errcode='23505';
    end if;
    return true;
  end if;
  insert into marketplace_private.review_photo_upload_slots(order_id,buyer_id,action_id,slot,stored_sha256,state)
    values(p_order_id,v_actor,p_action_id,p_slot,p_stored_sha256,'prepared');
  return true;
end;$$;

create function public.marketplace_commit_review_photo_upload(
  p_order_id uuid,p_action_id uuid,p_slot integer,p_stored_sha256 text
) returns boolean language plpgsql security definer set search_path='' as $$
declare
  v_actor uuid:=auth.uid();
  v_batch marketplace_private.review_photo_upload_batches;
  v_slot marketplace_private.review_photo_upload_slots;
  v_path text;
begin
  if v_actor is null or not coalesce(marketplace_private.is_verified_user(),false) then
    raise exception 'Verified account required.' using errcode='42501';
  end if;
  if p_order_id is null or p_action_id is null or p_slot not between 1 and 6
     or p_stored_sha256 is null or p_stored_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid photo upload.' using errcode='23514';
  end if;
  perform 1 from public.orders where id=p_order_id and buyer_id=v_actor for update;
  if not found then raise exception 'Review photo upload not permitted.' using errcode='42501'; end if;
  select * into v_batch from marketplace_private.review_photo_upload_batches where order_id=p_order_id for update;
  if not found or v_batch.buyer_id is distinct from v_actor or v_batch.action_id is distinct from p_action_id
     or v_batch.state<>'active' then
    raise exception 'Review photo upload is no longer active.' using errcode='23505';
  end if;
  select * into v_slot from marketplace_private.review_photo_upload_slots
    where order_id=p_order_id and action_id=p_action_id and slot=p_slot for update;
  if not found or v_slot.state='cancelled' or v_slot.stored_sha256 is distinct from p_stored_sha256 then
    raise exception 'Review photo upload is no longer active.' using errcode='23505';
  end if;
  v_path:=v_actor::text||'/'||p_order_id::text||'/'||p_action_id::text||'/'||p_slot::text||'.webp';
  if not exists(select 1 from storage.objects where bucket_id='review-photos' and name=v_path) then
    raise exception 'Review photo storage upload is incomplete.' using errcode='23514';
  end if;
  update marketplace_private.review_photo_upload_slots
     set state='uploaded',uploaded_at=coalesce(uploaded_at,clock_timestamp())
   where order_id=p_order_id and action_id=p_action_id and slot=p_slot;
  return true;
end;$$;

create function public.marketplace_cancel_review_photo_upload(
  p_order_id uuid,p_action_id uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=auth.uid();v_batch marketplace_private.review_photo_upload_batches;v_delay interval:=interval '10 minutes';
begin
  if v_actor is null or not coalesce(marketplace_private.is_verified_user(),false) then
    raise exception 'Verified account required.' using errcode='42501';
  end if;
  if p_order_id is null or p_action_id is null then raise exception 'Invalid photo cancellation.' using errcode='23514'; end if;
  perform 1 from public.orders where id=p_order_id and buyer_id=v_actor for update;
  if not found then raise exception 'Review photo cancellation not permitted.' using errcode='42501'; end if;
  select * into v_batch from marketplace_private.review_photo_upload_batches where order_id=p_order_id for update;
  if not found then return jsonb_build_object('cancelled',false,'reason','not_found'); end if;
  if v_batch.buyer_id is distinct from v_actor or v_batch.action_id is distinct from p_action_id then
    raise exception 'Review photo cancellation not permitted.' using errcode='42501';
  end if;
  if v_batch.state='submitted' then raise exception 'Submitted review photos are immutable.' using errcode='23505'; end if;
  if v_batch.state='cancelled' then return jsonb_build_object('cancelled',true,'idempotent',true); end if;
  update marketplace_private.review_photo_upload_batches
     set state='cancelled',cancelled_at=clock_timestamp(),updated_at=clock_timestamp()
   where order_id=p_order_id;
  update marketplace_private.review_photo_upload_slots set state='cancelled'
   where order_id=p_order_id and action_id=p_action_id and state in ('prepared','uploaded');
  insert into marketplace_private.review_photo_cleanup_queue(order_id,buyer_id,action_id,slot,object_path,not_before)
  select p_order_id,v_actor,p_action_id,s.slot,
    v_actor::text||'/'||p_order_id::text||'/'||p_action_id::text||'/'||s.slot::text||'.webp',clock_timestamp()+v_delay
  from marketplace_private.review_photo_upload_slots s
  where s.order_id=p_order_id and s.action_id=p_action_id
  on conflict (order_id,action_id,slot) do nothing;
  return jsonb_build_object('cancelled',true,'idempotent',false);
end;$$;

create function public.marketplace_claim_review_photo_cleanup(p_limit integer,p_lease uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if (auth.jwt()->>'role') is distinct from 'service_role' or p_lease is null
     or p_limit is null or p_limit not between 1 and 100 then
    raise exception 'Trusted cleanup worker required.' using errcode='42501';
  end if;
  return coalesce((
    with candidates as (
      select q.order_id,q.action_id,q.slot from marketplace_private.review_photo_cleanup_queue q
       where (q.state='pending' or (q.state='deleting' and q.lease_expires_at<=clock_timestamp()))
         and q.not_before<=clock_timestamp()
         and not exists(select 1 from marketplace_private.review_photo_sets s where s.order_id=q.order_id)
       order by q.not_before,q.created_at for update skip locked limit p_limit
    ), claimed as (
      update marketplace_private.review_photo_cleanup_queue q
         set state='deleting',lease_id=p_lease,lease_expires_at=clock_timestamp()+interval '5 minutes'
       from candidates c where (q.order_id,q.action_id,q.slot)=(c.order_id,c.action_id,c.slot)
       returning q.order_id,q.action_id,q.slot,q.object_path
    ) select jsonb_agg(jsonb_build_object('orderId',order_id,'actionId',action_id,'slot',slot,'path',object_path)) from claimed
  ),'[]'::jsonb);
end;$$;

create function public.marketplace_finish_review_photo_cleanup(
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
     and not exists(select 1 from marketplace_private.review_photo_sets s where s.order_id=q.order_id);
  if not found then raise exception 'Review photo cleanup lease changed.' using errcode='23505'; end if;
end;$$;

create or replace function public.marketplace_submit_order_review_with_photos(
  p_order_id uuid,p_service jsonb,p_product jsonb,p_photo_count integer
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_actor uuid:=auth.uid();v_result jsonb;v_set marketplace_private.review_photo_sets;
  v_batch marketplace_private.review_photo_upload_batches;v_product_action uuid;
  v_service_id uuid;v_product_id uuid;v_slot integer;v_path text;
begin
  if v_actor is null or not coalesce(marketplace_private.is_verified_user(),false) then raise exception 'Verified account required.' using errcode='42501'; end if;
  if p_order_id is null or p_photo_count not between 1 and 6 then raise exception 'Choose one to six review photos.' using errcode='23514'; end if;
  -- Pair authority takes deterministic action locks and the order lock. The
  -- cancellation path takes that same order lock before its batch lock.
  v_result:=public.marketplace_submit_order_review_pair(p_order_id,p_service,p_product);
  v_product_action:=(p_product->>'actionId')::uuid;
  v_service_id:=(v_result->0->>'reviewId')::uuid; v_product_id:=(v_result->1->>'reviewId')::uuid;
  select * into v_set from marketplace_private.review_photo_sets where order_id=p_order_id for update;
  if found then
    if v_set.buyer_id is distinct from v_actor or v_set.service_review_id is distinct from v_service_id
       or v_set.product_review_id is distinct from v_product_id or v_set.product_action_id is distinct from v_product_action
       or v_set.photo_count is distinct from p_photo_count then raise exception 'Review photo command conflict.' using errcode='23505'; end if;
    return v_result;
  end if;
  if coalesce((v_result->0->>'idempotent')::boolean,false) or coalesce((v_result->1->>'idempotent')::boolean,false) then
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

revoke all on function public.marketplace_prepare_review_photo_upload(uuid,text,uuid,integer,text),
  public.marketplace_commit_review_photo_upload(uuid,uuid,integer,text),
  public.marketplace_cancel_review_photo_upload(uuid,uuid),
  public.marketplace_claim_review_photo_cleanup(integer,uuid),
  public.marketplace_finish_review_photo_cleanup(uuid,uuid,integer,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.marketplace_prepare_review_photo_upload(uuid,text,uuid,integer,text),
  public.marketplace_commit_review_photo_upload(uuid,uuid,integer,text),
  public.marketplace_cancel_review_photo_upload(uuid,uuid) to authenticated;
grant execute on function public.marketplace_claim_review_photo_cleanup(integer,uuid),
  public.marketplace_finish_review_photo_cleanup(uuid,uuid,integer,uuid) to service_role;

notify pgrst,'reload schema';
commit;
