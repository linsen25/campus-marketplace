-- UU: align shared Shop transaction admission with verified account eligibility.
-- Keep existing triggers, ACL, membership, identity and stock checks intact.
DO $uu_guard$
DECLARE
  target regprocedure := to_regprocedure('marketplace_private.guard_new_shop_transaction()');
  old_body text := $uu_body$
declare
  source public.listings;
  shop public.shops;
  entitlement jsonb;
  admission boolean:=false;
  actor uuid:=auth.uid();
  row_data jsonb:=to_jsonb(new);
begin
  if new.listing_id is null then return new;end if;
  -- All transaction paths already take the Listing first. Keep that shared lock
  -- while membership is checked so publication/Sold/reservation cannot race it.
  select * into source from public.listings where id=new.listing_id for share;
  if source.id is null or source.listing_channel<>'shop' then return new;end if;

  select enabled into admission
    from marketplace_private.shop_transaction_admission
    where singleton for share;
  if admission is distinct from true then
    raise exception 'New Shop transactions are not available.' using errcode='42501';
  end if;
  if actor is null or not coalesce(marketplace_private.is_western_user(),false) then
    raise exception 'Verified Western account required.' using errcode='42501';
  end if;
  if source.published_at is null or source.status<>'available'
    or source.reserved_order_id is not null then
    raise exception 'Published available Shop product required.' using errcode='23514';
  end if;
  if (row_data->>'seller_id')::uuid is distinct from source.seller_id
    or (row_data->>'buyer_id')::uuid is null
    or (row_data->>'buyer_id')::uuid=source.seller_id
    or actor not in((row_data->>'buyer_id')::uuid,(row_data->>'seller_id')::uuid)
    or (row_data->>'listing_origin_id')::uuid is distinct from source.id then
    raise exception 'Trusted Shop transaction participants required.' using errcode='42501';
  end if;

  -- Match the established B12/B14 lock order after the Listing lock:
  -- Shop -> membership -> entitlement evaluated after the serialization lock.
  select * into shop from public.shops where owner_id=source.seller_id for key share;
  if shop.id is null then
    raise exception 'Owned Shop required.' using errcode='42501';
  end if;
  perform 1 from marketplace_private.shop_memberships
    where owner_id=source.seller_id for update;
  if not found then
    raise exception 'Operating Shop membership required.' using errcode='42501';
  end if;
  entitlement:=marketplace_private.shop_entitlements(source.seller_id,clock_timestamp());
  if not coalesce((entitlement->>'canOperateShop')::boolean,false) then
    raise exception 'Operating Shop membership required.' using errcode='42501';
  end if;
  return new;
end;$uu_body$;
  new_body text := $uu_body$
declare
  source public.listings;
  shop public.shops;
  entitlement jsonb;
  admission boolean:=false;
  actor uuid:=auth.uid();
  row_data jsonb:=to_jsonb(new);
begin
  if new.listing_id is null then return new;end if;
  -- All transaction paths already take the Listing first. Keep that shared lock
  -- while membership is checked so publication/Sold/reservation cannot race it.
  select * into source from public.listings where id=new.listing_id for share;
  if source.id is null or source.listing_channel<>'shop' then return new;end if;

  select enabled into admission
    from marketplace_private.shop_transaction_admission
    where singleton for share;
  if admission is distinct from true then
    raise exception 'New Shop transactions are not available.' using errcode='42501';
  end if;
  if actor is null or not coalesce(marketplace_private.is_verified_user(),false) then
    raise exception 'Verified account required.' using errcode='42501';
  end if;
  if source.published_at is null or source.status<>'available'
    or source.reserved_order_id is not null then
    raise exception 'Published available Shop product required.' using errcode='23514';
  end if;
  if (row_data->>'seller_id')::uuid is distinct from source.seller_id
    or (row_data->>'buyer_id')::uuid is null
    or (row_data->>'buyer_id')::uuid=source.seller_id
    or actor not in((row_data->>'buyer_id')::uuid,(row_data->>'seller_id')::uuid)
    or (row_data->>'listing_origin_id')::uuid is distinct from source.id then
    raise exception 'Trusted Shop transaction participants required.' using errcode='42501';
  end if;

  -- Match the established B12/B14 lock order after the Listing lock:
  -- Shop -> membership -> entitlement evaluated after the serialization lock.
  select * into shop from public.shops where owner_id=source.seller_id for key share;
  if shop.id is null then
    raise exception 'Owned Shop required.' using errcode='42501';
  end if;
  perform 1 from marketplace_private.shop_memberships
    where owner_id=source.seller_id for update;
  if not found then
    raise exception 'Operating Shop membership required.' using errcode='42501';
  end if;
  entitlement:=marketplace_private.shop_entitlements(source.seller_id,clock_timestamp());
  if not coalesce((entitlement->>'canOperateShop')::boolean,false) then
    raise exception 'Operating Shop membership required.' using errcode='42501';
  end if;
  return new;
end;$uu_body$;
  original pg_catalog.pg_proc%ROWTYPE;
  updated pg_catalog.pg_proc%ROWTYPE;
  trigger_names text[];
  definition text;
BEGIN
  IF target IS NULL THEN RAISE EXCEPTION 'UU BLOCKED: guard missing'; END IF;
  SELECT * INTO STRICT original FROM pg_catalog.pg_proc WHERE oid=target;
  IF replace(original.prosrc, chr(13), '') NOT IN (old_body,new_body)
     OR NOT original.prosecdef OR original.provolatile <> 'v'
     OR original.proowner <> 'postgres'::regrole
     OR original.proconfig IS DISTINCT FROM ARRAY['search_path=""']::text[]
     OR has_function_privilege('anon',target,'EXECUTE')
     OR has_function_privilege('authenticated',target,'EXECUTE')
     OR has_function_privilege('service_role',target,'EXECUTE') THEN
    RAISE EXCEPTION 'UU BLOCKED: guard definition or ACL drift';
  END IF;
  IF to_regprocedure('marketplace_private.is_verified_user()') IS NULL THEN
    RAISE EXCEPTION 'UU BLOCKED: verified account helper missing';
  END IF;
  SELECT array_agg(c.relname::text||':'||t.tgname::text ORDER BY c.relname,t.tgname)
    INTO trigger_names
    FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE t.tgfoid=target AND NOT t.tgisinternal AND n.nspname='public' AND t.tgenabled IN ('O','A');
  IF trigger_names IS DISTINCT FROM ARRAY['conversations:b14_new_shop_conversation_guard','order_requests:b14_new_shop_offer_guard','orders:b14_new_shop_order_guard']::text[] THEN
    RAISE EXCEPTION 'UU BLOCKED: unexpected trigger bindings';
  END IF;
  IF replace(original.prosrc,chr(13),'')=old_body THEN
    definition := pg_get_functiondef(target);
    EXECUTE replace(replace(definition,'marketplace_private.is_western_user()','marketplace_private.is_verified_user()'),'Verified Western account required.','Verified account required.');
  END IF;
  SELECT * INTO STRICT updated FROM pg_catalog.pg_proc WHERE oid=target;
  IF replace(updated.prosrc,chr(13),'') IS DISTINCT FROM new_body
    OR updated.proacl IS DISTINCT FROM original.proacl
    OR updated.proowner IS DISTINCT FROM original.proowner
    OR updated.proconfig IS DISTINCT FROM original.proconfig
    OR updated.prosecdef IS DISTINCT FROM original.prosecdef
    OR updated.provolatile IS DISTINCT FROM original.provolatile THEN
    RAISE EXCEPTION 'UU BLOCKED: post-change verification failed';
  END IF;
END;
$uu_guard$;
