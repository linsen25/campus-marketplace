-- Adds Image URL 1–6 support to the already-deployed CSV batch RPC without
-- changing its tables, owner checks, Shop checks, or idempotency semantics.
begin;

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
         'fulfillment','paymentMethod','pickupArea','estimatedDeliveryFeeCents','imageUrls'))
      or not (row_input ?& array['line','title','description','priceCents','category','condition','fulfillment','paymentMethod','estimatedDeliveryFeeCents','imageUrls'])
      or jsonb_typeof(row_input->'line') <> 'number'
      or jsonb_typeof(row_input->'title') <> 'string'
      or jsonb_typeof(row_input->'description') <> 'string'
      or jsonb_typeof(row_input->'priceCents') <> 'number'
      or jsonb_typeof(row_input->'category') <> 'string'
      or jsonb_typeof(row_input->'condition') <> 'string'
      or jsonb_typeof(row_input->'fulfillment') <> 'string'
      or jsonb_typeof(row_input->'paymentMethod') <> 'string'
      or jsonb_typeof(row_input->'estimatedDeliveryFeeCents') <> 'number'
      or jsonb_typeof(row_input->'imageUrls') <> 'array' then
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
      or jsonb_array_length(row_input->'imageUrls') not between 1 and 6
      or exists(select 1 from jsonb_array_elements(row_input->'imageUrls') image_url
        where jsonb_typeof(image_url)<>'string'
          or length(image_url #>> '{}') not between 1 and 2048
          or (image_url #>> '{}') !~ '^https://')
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

revoke all on function public.marketplace_create_listing_import_batch(text,uuid,jsonb)
  from public, anon, service_role;
grant execute on function public.marketplace_create_listing_import_batch(text,uuid,jsonb)
  to authenticated;

commit;
