-- CSV batch-import foundation.  This migration intentionally records only
-- owner-scoped, server-validated work items.  It never creates, publishes, or
-- finalizes a listing; Phase 2 must attach verified media and a verified
-- meeting place before it can reuse the normal single-listing creation flow.
begin;

create table marketplace_private.listing_import_batches (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete restrict,
  listing_channel text not null check (listing_channel in ('resale','shop')),
  action_id uuid not null,
  request_rows jsonb not null check (jsonb_typeof(request_rows) = 'array'),
  row_count integer not null check (row_count between 1 and 100),
  status text not null default 'awaiting_media'
    check (status in ('awaiting_media','ready_to_create','processing','completed','failed','cancelled')),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  unique (owner_id, action_id)
);

create table marketplace_private.listing_import_rows (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references marketplace_private.listing_import_batches(id) on delete restrict,
  source_line integer not null check (source_line >= 2),
  input jsonb not null check (jsonb_typeof(input) = 'object'),
  status text not null default 'awaiting_media'
    check (status in ('awaiting_media','ready_to_create','creating','created','failed','cancelled')),
  error_code text,
  error_summary text,
  created_listing_id uuid references public.listings(id) on delete restrict,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  unique (batch_id, source_line)
);

create index listing_import_batches_owner_created_idx
  on marketplace_private.listing_import_batches(owner_id, created_at desc);
create index listing_import_rows_batch_created_idx
  on marketplace_private.listing_import_rows(batch_id, source_line);

alter table marketplace_private.listing_import_batches enable row level security;
alter table marketplace_private.listing_import_batches force row level security;
alter table marketplace_private.listing_import_rows enable row level security;
alter table marketplace_private.listing_import_rows force row level security;

revoke all on table marketplace_private.listing_import_batches,
  marketplace_private.listing_import_rows from public, anon, authenticated, service_role;

create or replace function public.marketplace_create_listing_import_batch(
  p_channel text,
  p_action_id uuid,
  p_rows jsonb
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  existing marketplace_private.listing_import_batches%rowtype;
  inserted marketplace_private.listing_import_batches%rowtype;
  row_input jsonb;
  source_line integer;
  row_count integer;
begin
  if actor is null or not coalesce(marketplace_private.is_verified_user(), false) then
    raise exception 'Verified account required.' using errcode='42501';
  end if;
  if p_channel not in ('resale','shop') or p_action_id is null
    or jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'Invalid listing import request.' using errcode='23514';
  end if;
  row_count := jsonb_array_length(p_rows);
  if row_count < 1 or row_count > 100 then
    raise exception 'Listing import must contain between 1 and 100 rows.' using errcode='23514';
  end if;
  if p_channel = 'shop' and not coalesce(marketplace_private.is_shop_operator(actor), false) then
    raise exception 'Owned Shop required.' using errcode='42501';
  end if;

  -- Lock the action-id record before comparing the complete canonical request.
  select * into existing from marketplace_private.listing_import_batches
   where owner_id=actor and action_id=p_action_id for update;
  if found then
    if existing.listing_channel is distinct from p_channel
      or existing.request_rows is distinct from p_rows then
      raise exception 'Conflicting listing import retry.' using errcode='23505';
    end if;
    return jsonb_build_object('batchId',existing.id,'status',existing.status,'rowCount',existing.row_count);
  end if;

  for row_input in select value from jsonb_array_elements(p_rows) loop
    if jsonb_typeof(row_input) <> 'object'
      or exists (select 1 from jsonb_object_keys(row_input) key where key not in
        ('line','title','description','priceCents','category','subcategory','condition',
         'fulfillment','paymentMethod','pickupArea','estimatedDeliveryFeeCents'))
      or not (row_input ?& array['line','title','description','priceCents','category','condition','fulfillment','paymentMethod','estimatedDeliveryFeeCents'])
      or jsonb_typeof(row_input->'line') <> 'number'
      or jsonb_typeof(row_input->'title') <> 'string'
      or jsonb_typeof(row_input->'description') <> 'string'
      or jsonb_typeof(row_input->'priceCents') <> 'number'
      or jsonb_typeof(row_input->'category') <> 'string'
      or jsonb_typeof(row_input->'condition') <> 'string'
      or jsonb_typeof(row_input->'fulfillment') <> 'string'
      or jsonb_typeof(row_input->'paymentMethod') <> 'string'
      or jsonb_typeof(row_input->'estimatedDeliveryFeeCents') <> 'number' then
      raise exception 'Invalid listing import row.' using errcode='23514';
    end if;
    source_line := (row_input->>'line')::integer;
    if (row_input->>'line') !~ '^[0-9]+$' or source_line < 2
      or length(row_input->>'title') not between 1 and 120
      or length(row_input->>'description') > 5000
      or (row_input->>'priceCents') !~ '^[0-9]+$'
      or (row_input->>'estimatedDeliveryFeeCents') !~ '^[0-9]+$'
      or row_input->>'fulfillment' <> 'DELIVERY'
      or row_input->>'paymentMethod' not in ('interac_etransfer','uu_pay')
      or (p_channel='shop' and row_input->>'condition' <> 'new') then
      raise exception 'Listing import row does not satisfy the current CSV contract.' using errcode='23514';
    end if;
  end loop;
  if (select count(*) from (select (value->>'line')::integer from jsonb_array_elements(p_rows)) lines)
     <> (select count(distinct (value->>'line')::integer) from jsonb_array_elements(p_rows)) then
    raise exception 'Listing import source lines must be unique.' using errcode='23514';
  end if;

  insert into marketplace_private.listing_import_batches(owner_id,listing_channel,action_id,request_rows,row_count)
  values(actor,p_channel,p_action_id,p_rows,row_count) returning * into inserted;
  insert into marketplace_private.listing_import_rows(batch_id,source_line,input)
    select inserted.id,(value->>'line')::integer,value from jsonb_array_elements(p_rows);
  return jsonb_build_object('batchId',inserted.id,'status',inserted.status,'rowCount',inserted.row_count);
end;$$;

create or replace function public.marketplace_get_listing_import_batch(p_batch_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  batch marketplace_private.listing_import_batches%rowtype;
begin
  if actor is null or not coalesce(marketplace_private.is_verified_user(), false) then
    raise exception 'Verified account required.' using errcode='42501';
  end if;
  select * into batch from marketplace_private.listing_import_batches
    where id=p_batch_id and owner_id=actor;
  if not found then raise exception 'Listing import batch not found.' using errcode='42501'; end if;
  return jsonb_build_object(
    'batchId',batch.id,'channel',batch.listing_channel,'status',batch.status,
    'rowCount',batch.row_count,'createdAt',batch.created_at,'updatedAt',batch.updated_at,
    'rows',(select coalesce(jsonb_agg(jsonb_build_object(
      'line',r.source_line,'input',r.input,'status',r.status,
      'errorCode',r.error_code,'errorSummary',r.error_summary,
      'createdListingId',r.created_listing_id) order by r.source_line),'[]'::jsonb)
      from marketplace_private.listing_import_rows r where r.batch_id=batch.id)
  );
end;$$;

revoke all on function public.marketplace_create_listing_import_batch(text,uuid,jsonb),
  public.marketplace_get_listing_import_batch(uuid) from public, anon, service_role;
grant execute on function public.marketplace_create_listing_import_batch(text,uuid,jsonb),
  public.marketplace_get_listing_import_batch(uuid) to authenticated;

commit;
