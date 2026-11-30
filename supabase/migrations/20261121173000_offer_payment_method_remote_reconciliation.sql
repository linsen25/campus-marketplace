-- Reconcile the known deployed Offer state without replaying historical files.
-- The deployed mutation function already has the private-price rule and is
-- deliberately left untouched.
begin;

do $bridge$
declare
  fn regprocedure := 'marketplace_private.validate_offer_terms(jsonb,timestamptz)'::regprocedure;
  old_definition text;
  new_definition text;
  old_owner oid;
  old_security boolean;
  old_config text[];
  old_acl aclitem[];
  new_owner oid;
  new_security boolean;
  new_config text[];
  new_acl aclitem[];
begin
  select pg_get_functiondef(p.oid),p.proowner,p.prosecdef,p.proconfig,p.proacl
    into old_definition,old_owner,old_security,old_config,old_acl
    from pg_proc p where p.oid=fn::oid;
  if old_definition is null
     or strpos(old_definition,$modes$not in('uu_pay','external','in_person','interac_etransfer')$modes$)=0 then
    raise exception 'Unexpected Offer validator; reconciliation aborted.' using errcode='P0001';
  end if;
  if strpos(old_definition,'payment_method')<>0 then
    if strpos(old_definition,$existingkeys$keys:=array['item_amount_cents','fulfillment','note','payment_mode','payment_mode_version','payment_method'];$existingkeys$)=0
       or strpos(old_definition,'Invalid payment method.')=0 then
      raise exception 'Unexpected existing payment method validator.' using errcode='P0001';
    end if;
    return;
  end if;
  if strpos(old_definition,$keys$keys:=array['item_amount_cents','fulfillment','note','payment_mode','payment_mode_version'];$keys$)=0 then
    raise exception 'Unexpected Offer validator keys; reconciliation aborted.' using errcode='P0001';
  end if;
  new_definition:=replace(old_definition,
    $keys$keys:=array['item_amount_cents','fulfillment','note','payment_mode','payment_mode_version'];$keys$,
    $newkeys$if v ? 'payment_method' and (jsonb_typeof(v->'payment_method') is distinct from 'string' or ((marketplace_private.payment_mode(v)='uu_pay' and v->>'payment_method'<>'uu_pay') or (marketplace_private.payment_mode(v)='external' and v->>'payment_method' not in('in_person','interac_etransfer')))) then raise exception 'Invalid payment method.' using errcode='23514';end if; keys:=array['item_amount_cents','fulfillment','note','payment_mode','payment_mode_version','payment_method'];$newkeys$);
  if new_definition=old_definition then raise exception 'Offer validator patch was not applied.' using errcode='P0001';end if;
  execute new_definition;
  select p.proowner,p.prosecdef,p.proconfig,p.proacl
    into new_owner,new_security,new_config,new_acl from pg_proc p where p.oid=fn::oid;
  if new_owner is distinct from old_owner or new_security is distinct from old_security
     or new_config is distinct from old_config or new_acl is distinct from old_acl then
    raise exception 'Offer validator security metadata changed unexpectedly.' using errcode='P0001';
  end if;
end;
$bridge$;

-- Private Offer price is not constrained by the current public asking price.
create or replace function marketplace_private.offer_accept_eligibility(r public.order_requests)
returns text language plpgsql volatile security definer set search_path='' as $$
declare l public.listings;
begin
 if r.protocol_version<>2 or r.status<>'active' then return 'offer_not_active';end if;
 if r.offer_terms->>'fulfillment'='on_campus' and (r.offer_terms->>'scheduled_at')::timestamptz<=clock_timestamp() then return 'offer_expired';end if;
 select * into l from public.listings where id=r.listing_id;
 if l.id is null or l.published_at is null or l.status<>'available' then return 'listing_unavailable';end if;
 if r.offer_terms is null or r.listing_material_hash_at_offer is null
    or r.listing_material_hash_at_offer is distinct from marketplace_private.listing_media_material_hash(l.id)
 then return 'listing_changed';end if;
 return null;
end;$$;

revoke all on function marketplace_private.offer_accept_eligibility(public.order_requests)
  from public,anon,authenticated,service_role;
commit;
