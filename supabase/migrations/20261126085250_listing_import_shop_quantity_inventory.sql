-- Shop CSV quantity bridge.  This leaves ordinary Shop creation at its
-- established one-unit default and makes imported initial inventory auditable.
begin;

do $preflight$
declare v_reason_constraint text;
begin
  if to_regprocedure('public.marketplace_create_listing_import_batch(text,uuid,jsonb)') is null
     or to_regprocedure('public.marketplace_claim_listing_import_row(uuid,integer)') is null
     or to_regprocedure('public.marketplace_record_listing_import_row(uuid,integer,uuid,text)') is null
     or to_regprocedure('marketplace_private.is_verified_user()') is null
     or to_regprocedure('marketplace_private.is_shop_operator(uuid)') is null
     or to_regclass('marketplace_private.listing_import_batches') is null
     or to_regclass('marketplace_private.listing_import_rows') is null
     or to_regclass('marketplace_private.shop_inventory') is null
     or to_regclass('marketplace_private.shop_inventory_adjustments') is null then
    raise exception 'Listing import and Shop inventory prerequisites are not installed.'
      using errcode='55000';
  end if;
  select pg_get_constraintdef(c.oid) into v_reason_constraint
    from pg_constraint c
   where c.conrelid='marketplace_private.shop_inventory_adjustments'::regclass
     and c.conname='shop_inventory_adjustments_reason_check';
  if v_reason_constraint is null
     or position('initial_backfill' in v_reason_constraint)=0
     or position('creation_initialization' in v_reason_constraint)=0
     or position('manual_adjustment' in v_reason_constraint)=0 then
    raise exception 'Unexpected Shop inventory adjustment reason constraint.'
      using errcode='55000';
  end if;
end;
$preflight$;

alter table marketplace_private.shop_inventory_adjustments
  drop constraint shop_inventory_adjustments_reason_check;
alter table marketplace_private.shop_inventory_adjustments
  add constraint shop_inventory_adjustments_reason_check
  check (reason in ('initial_backfill','creation_initialization','manual_adjustment','import_initialization'));

create or replace function public.marketplace_create_shop_listing_import_batch(
  p_channel text, p_action_id uuid, p_rows jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid(); row_input jsonb; normalized jsonb:='[]'::jsonb;
  result jsonb; source_line integer; quantity numeric;
begin
  if actor is null or not coalesce(marketplace_private.is_verified_user(),false)
     or not coalesce(marketplace_private.is_shop_operator(actor),false) then
    raise exception 'Owned Shop required.' using errcode='42501';
  end if;
  if p_channel<>'shop' or p_action_id is null or jsonb_typeof(p_rows)<>'array'
     or jsonb_array_length(p_rows) not between 1 and 100 then
    raise exception 'Valid Shop import rows and action ID required.' using errcode='23514';
  end if;
  for row_input in select value from jsonb_array_elements(p_rows) loop
    if jsonb_typeof(row_input)<>'object'
       or jsonb_typeof(row_input->'line')<>'number'
       or jsonb_typeof(row_input->'quantity')<>'number'
       or (row_input->>'line')::numeric<>trunc((row_input->>'line')::numeric)
       or (row_input->>'quantity')::numeric<>trunc((row_input->>'quantity')::numeric)
       or (row_input->>'quantity')::numeric not between 1 and 10000 then
      raise exception 'Shop import quantity must be a whole number from 1 to 10,000.' using errcode='23514';
    end if;
    normalized:=normalized || jsonb_build_array(row_input-'quantity');
  end loop;
  result:=public.marketplace_create_listing_import_batch('shop',p_action_id,normalized);
  for row_input in select value from jsonb_array_elements(p_rows) loop
    source_line:=(row_input->>'line')::integer;
    quantity:=(row_input->>'quantity')::numeric;
    update marketplace_private.listing_import_rows r
       set input=jsonb_set(r.input,'{quantity}',to_jsonb(quantity::integer),true)
     where r.batch_id=(result->>'batchId')::uuid and r.source_line=source_line
       and exists(
         select 1 from marketplace_private.listing_import_batches b
          where b.id=r.batch_id and b.owner_id=actor and b.listing_channel='shop'
       )
       and (not (r.input ? 'quantity') or r.input->>'quantity'=quantity::text);
    if not found then
      raise exception 'Conflicting Shop import retry.' using errcode='23505';
    end if;
  end loop;
  return result;
end;$$;

create or replace function public.marketplace_initialize_listing_import_inventory(
  p_batch_id uuid, p_source_line integer, p_listing_id uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid(); r marketplace_private.listing_import_rows;
  l public.listings; i marketplace_private.shop_inventory; prior marketplace_private.shop_inventory_adjustments;
  requested integer; delta_value integer;
begin
  if actor is null or not coalesce(marketplace_private.is_verified_user(),false)
     or not coalesce(marketplace_private.is_shop_operator(actor),false) then
    raise exception 'Owned Shop required.' using errcode='42501';
  end if;
  select lir.* into r from marketplace_private.listing_import_rows lir
   join marketplace_private.listing_import_batches b on b.id=lir.batch_id
   where lir.batch_id=p_batch_id and lir.source_line=p_source_line and b.owner_id=actor
   for update;
  if not found or not exists(
       select 1 from marketplace_private.listing_import_batches b
        where b.id=r.batch_id and b.listing_channel='shop'
     ) or r.created_listing_id is distinct from p_listing_id then
    raise exception 'Owned Shop import row required.' using errcode='42501';
  end if;
  if jsonb_typeof(r.input->'quantity')<>'number'
     or (r.input->>'quantity')::numeric<>trunc((r.input->>'quantity')::numeric)
     or (r.input->>'quantity')::numeric not between 1 and 10000 then
    raise exception 'Valid Shop import quantity required.' using errcode='23514';
  end if;
  requested:=(r.input->>'quantity')::integer;
  select * into l from public.listings where id=p_listing_id for key share;
  if not found or l.listing_channel<>'shop' or l.seller_id is distinct from actor then
    raise exception 'Owned Shop product required.' using errcode='42501';
  end if;
  select * into i from marketplace_private.shop_inventory where listing_id=p_listing_id for update;
  if not found then raise exception 'Inventory is not initialized for this Shop product.' using errcode='23514'; end if;
  select * into prior from marketplace_private.shop_inventory_adjustments
   where inventory_listing_id=i.listing_id and action_id=r.creation_action_id;
  if found then
    if prior.reason<>'import_initialization' or prior.after_on_hand_quantity<>requested then
      raise exception 'Conflicting Shop import inventory retry.' using errcode='23505';
    end if;
    return jsonb_build_object('listingId',i.listing_id,'onHandQuantity',i.on_hand_quantity,'idempotent',true);
  end if;
  if requested=1 then
    return jsonb_build_object('listingId',i.listing_id,'onHandQuantity',i.on_hand_quantity,'idempotent',true);
  end if;
  if i.on_hand_quantity<>1 or i.reserved_quantity<>0 then
    raise exception 'Shop import inventory has already changed.' using errcode='23505';
  end if;
  delta_value:=requested-i.on_hand_quantity;
  update marketplace_private.shop_inventory
     set on_hand_quantity=requested, revision=revision+1, updated_at=clock_timestamp()
   where listing_id=i.listing_id returning * into i;
  insert into marketplace_private.shop_inventory_adjustments(
    inventory_listing_id,listing_id,shop_id,actor_id,action_id,reason,delta,before_on_hand_quantity,after_on_hand_quantity
  ) values(i.listing_id,i.listing_id,i.shop_id,actor,r.creation_action_id,'import_initialization',delta_value,1,requested);
  return jsonb_build_object('listingId',i.listing_id,'onHandQuantity',i.on_hand_quantity,'idempotent',false);
end;$$;

revoke all on function public.marketplace_create_shop_listing_import_batch(text,uuid,jsonb),
  public.marketplace_initialize_listing_import_inventory(uuid,integer,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.marketplace_create_shop_listing_import_batch(text,uuid,jsonb),
  public.marketplace_initialize_listing_import_inventory(uuid,integer,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
