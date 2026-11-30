begin;

do $preflight$
begin
  if to_regprocedure('marketplace_private.is_verified_user()') is null
     or to_regprocedure('marketplace_private.is_shop_operator(uuid)') is null
     or to_regclass('public.listings') is null then
    raise exception 'Shop duplicate preview prerequisites are not installed.' using errcode='55000';
  end if;
end;
$preflight$;

create or replace function public.marketplace_find_shop_import_duplicates(p_rows jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); row_input jsonb; result jsonb:='[]'::jsonb;
begin
  if actor is null or not coalesce(marketplace_private.is_verified_user(),false)
     or not coalesce(marketplace_private.is_shop_operator(actor),false) then
    raise exception 'Owned Shop required.' using errcode='42501';
  end if;
  if jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows) not between 1 and 100 then
    raise exception 'Valid Shop import rows required.' using errcode='23514';
  end if;
  for row_input in select value from jsonb_array_elements(p_rows) loop
    if jsonb_typeof(row_input)<>'object'
       or jsonb_typeof(row_input->'line')<>'number'
       or jsonb_typeof(row_input->'title')<>'string'
       or jsonb_typeof(row_input->'category')<>'string'
       or jsonb_typeof(row_input->'priceCents')<>'number' then
      raise exception 'Valid Shop import row required.' using errcode='23514';
    end if;
    if (row_input->>'line') !~ '^[0-9]+$'
       or char_length(row_input->>'line')>7
       or (row_input->>'priceCents') !~ '^[0-9]+$'
       or char_length(row_input->>'priceCents')>16 then
      raise exception 'Valid Shop import row required.' using errcode='23514';
    end if;
    if (row_input->>'line')::numeric<>trunc((row_input->>'line')::numeric)
       or (row_input->>'priceCents')::numeric<>trunc((row_input->>'priceCents')::numeric)
       or (row_input->>'line')::numeric not between 2 and 1000000
       or (row_input->>'priceCents')::numeric not between 0 and 9007199254740991 then
      raise exception 'Valid Shop import row required.' using errcode='23514';
    end if;
    if exists(
      select 1 from public.listings l
       where l.seller_id=actor and l.listing_channel='shop'
         and l.status='available'
         and lower(btrim(l.title))=lower(btrim(row_input->>'title'))
         and l.category=row_input->>'category'
         and l.price_cents=(row_input->>'priceCents')::bigint
    ) then
      result:=result || jsonb_build_array(jsonb_build_object(
        'line',(row_input->>'line')::integer,
        'reason','Similar product already exists in your Shop.'
      ));
    end if;
  end loop;
  return result;
end;$$;

revoke all on function public.marketplace_find_shop_import_duplicates(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.marketplace_find_shop_import_duplicates(jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
