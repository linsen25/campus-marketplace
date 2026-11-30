-- DELIVERY-only import execution keeps a durable action id on both the import
-- row and Resale listing, so a lost HTTP response cannot create a second item.
begin;
alter table public.listings add column import_action_id uuid;
create unique index listings_import_action_id_unique on public.listings(import_action_id) where import_action_id is not null;
alter table marketplace_private.listing_import_rows add column creation_action_id uuid not null default gen_random_uuid();
create unique index listing_import_rows_creation_action_unique on marketplace_private.listing_import_rows(creation_action_id);

create or replace function public.marketplace_claim_listing_import_row(p_batch_id uuid,p_source_line integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); b marketplace_private.listing_import_batches; r marketplace_private.listing_import_rows;
begin
  if actor is null or p_batch_id is null or p_source_line is null then raise exception 'Invalid listing import row.' using errcode='23514'; end if;
  select * into b from marketplace_private.listing_import_batches where id=p_batch_id and owner_id=actor for key share;
  if not found then raise exception 'Listing import batch not found.' using errcode='42501'; end if;
  select * into r from marketplace_private.listing_import_rows where batch_id=b.id and source_line=p_source_line for update;
  if not found then raise exception 'Listing import row not found.' using errcode='42501'; end if;
  if r.status='created' then return jsonb_build_object('state','created','listingId',r.created_listing_id,'actionId',r.creation_action_id,'input',r.input,'channel',b.listing_channel); end if;
  if r.status not in ('awaiting_media','failed','creating') then raise exception 'Listing import row is not ready.' using errcode='23514'; end if;
  update marketplace_private.listing_import_rows set status='creating',error_code=null,error_summary=null,updated_at=clock_timestamp() where id=r.id;
  update marketplace_private.listing_import_batches set status='processing',updated_at=clock_timestamp() where id=b.id and status in ('awaiting_media','ready_to_create','failed');
  return jsonb_build_object('state','creating','listingId',r.created_listing_id,'actionId',r.creation_action_id,'input',r.input,'channel',b.listing_channel);
end;$$;

create or replace function public.marketplace_record_listing_import_row(p_batch_id uuid,p_source_line integer,p_listing_id uuid,p_error text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); b marketplace_private.listing_import_batches; r marketplace_private.listing_import_rows;
begin
  if actor is null or p_batch_id is null or p_source_line is null then raise exception 'Invalid listing import row.' using errcode='23514'; end if;
  select * into b from marketplace_private.listing_import_batches where id=p_batch_id and owner_id=actor for key share;
  if not found then raise exception 'Listing import batch not found.' using errcode='42501'; end if;
  select * into r from marketplace_private.listing_import_rows where batch_id=b.id and source_line=p_source_line for update;
  if not found then raise exception 'Listing import row not found.' using errcode='42501'; end if;
  if r.created_listing_id is not null and r.created_listing_id is distinct from p_listing_id then raise exception 'Conflicting listing import retry.' using errcode='23505'; end if;
  if p_error is not null then
    if length(p_error)>1000 then raise exception 'Listing import error is invalid.' using errcode='23514'; end if;
    update marketplace_private.listing_import_rows set status='failed',error_code='creation_failed',error_summary=p_error,updated_at=clock_timestamp() where id=r.id;
    return jsonb_build_object('state','failed');
  end if;
  if p_listing_id is null or not exists(
    select 1 from public.listings l
    where l.id=p_listing_id and l.seller_id=actor
      and (
        (b.listing_channel='resale' and l.listing_channel='resale'
          and l.import_action_id=r.creation_action_id)
        or
        (b.listing_channel='shop' and l.listing_channel='shop'
          and l.id=r.creation_action_id)
      )
  ) then raise exception 'Imported Listing action does not match this row.' using errcode='23514'; end if;
  update marketplace_private.listing_import_rows set status='creating',created_listing_id=p_listing_id,updated_at=clock_timestamp() where id=r.id;
  return jsonb_build_object('state','creating','listingId',p_listing_id);
end;$$;
revoke all on function public.marketplace_claim_listing_import_row(uuid,integer),public.marketplace_record_listing_import_row(uuid,integer,uuid,text) from public,anon,service_role;
grant execute on function public.marketplace_claim_listing_import_row(uuid,integer),public.marketplace_record_listing_import_row(uuid,integer,uuid,text) to authenticated;

create function public.marketplace_complete_listing_import_row(p_batch_id uuid,p_source_line integer,p_listing_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); b marketplace_private.listing_import_batches; r marketplace_private.listing_import_rows;
begin
  select * into b from marketplace_private.listing_import_batches where id=p_batch_id and owner_id=actor for key share;
  select * into r from marketplace_private.listing_import_rows where batch_id=p_batch_id and source_line=p_source_line for update;
  if actor is null or b.id is null or r.id is null or r.created_listing_id is distinct from p_listing_id
     or not exists(
       select 1 from public.listings l
       where l.id=p_listing_id and l.seller_id=actor and l.published_at is not null
         and (
           (b.listing_channel='resale' and l.listing_channel='resale'
             and l.import_action_id=r.creation_action_id)
           or
           (b.listing_channel='shop' and l.listing_channel='shop'
             and l.id=r.creation_action_id)
         )
     ) then
    raise exception 'Published import Listing was not found.' using errcode='42501';
  end if;
  update marketplace_private.listing_import_rows set status='created',updated_at=clock_timestamp() where id=r.id;
  update marketplace_private.listing_import_batches set status=case when not exists(select 1 from marketplace_private.listing_import_rows x where x.batch_id=p_batch_id and x.status not in ('created','failed','cancelled')) then 'completed' else 'processing' end,updated_at=clock_timestamp() where id=p_batch_id;
  return jsonb_build_object('state','created','listingId',p_listing_id);
end; $$;
revoke all on function public.marketplace_complete_listing_import_row(uuid,integer,uuid) from public,anon,service_role;
grant execute on function public.marketplace_complete_listing_import_row(uuid,integer,uuid) to authenticated;
commit;
