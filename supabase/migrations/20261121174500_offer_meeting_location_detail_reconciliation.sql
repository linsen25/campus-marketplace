-- Adds an optional public clarification to private Meeting Offer terms.
-- Requires the payment-method reconciliation validator; no Listing place data is changed.
begin;

do $bridge$
declare
  fn regprocedure := 'marketplace_private.validate_offer_terms(jsonb,timestamptz)'::regprocedure;
  old_definition text; new_definition text;
  old_owner oid; old_security boolean; old_config text[]; old_acl aclitem[];
  new_owner oid; new_security boolean; new_config text[]; new_acl aclitem[];
begin
  select pg_get_functiondef(p.oid),p.proowner,p.prosecdef,p.proconfig,p.proacl
    into old_definition,old_owner,old_security,old_config,old_acl from pg_proc p where p.oid=fn::oid;
  if old_definition is null
     or strpos(old_definition,$keys$keys:=array['item_amount_cents','fulfillment','note','payment_mode','payment_mode_version','payment_method'];$keys$)=0
     or strpos(old_definition,'Invalid payment method.')=0
     or strpos(old_definition,'meeting_location_detail')<>0 then
    raise exception 'Unexpected Offer validator; location-detail reconciliation aborted.' using errcode='P0001';
  end if;
  new_definition:=replace(old_definition,
    $keys$keys:=array['item_amount_cents','fulfillment','note','payment_mode','payment_mode_version','payment_method'];$keys$,
    $newkeys$keys:=array['item_amount_cents','fulfillment','note','payment_mode','payment_mode_version','payment_method'];$newkeys$);
  new_definition:=replace(new_definition,
    $meetingkeys$keys:=keys||array['meetup_location','scheduled_at','meetup_location_provider','meetup_place_id'];$meetingkeys$,
    $newmeetingkeys$keys:=keys||array['meetup_location','meeting_location_detail','scheduled_at','meetup_location_provider','meetup_place_id'];$newmeetingkeys$);
  new_definition:=replace(new_definition,
    $meetingcheck$if (v ? 'meetup_location' and (jsonb_typeof(v->'meetup_location') is distinct from 'string' or char_length(btrim(v->>'meetup_location')) not between 1 and 120))$meetingcheck$,
    $newmeetingcheck$if (v ? 'meeting_location_detail' and (jsonb_typeof(v->'meeting_location_detail') is distinct from 'string' or char_length(btrim(v->>'meeting_location_detail'))>100)) or (v ? 'meetup_location' and (jsonb_typeof(v->'meetup_location') is distinct from 'string' or char_length(btrim(v->>'meetup_location')) not between 1 and 120))$newmeetingcheck$);
  if new_definition=old_definition then raise exception 'Location-detail validator patch was not applied.' using errcode='P0001';end if;
  execute new_definition;
  select p.proowner,p.prosecdef,p.proconfig,p.proacl into new_owner,new_security,new_config,new_acl from pg_proc p where p.oid=fn::oid;
  if new_owner is distinct from old_owner or new_security is distinct from old_security or new_config is distinct from old_config or new_acl is distinct from old_acl then
    raise exception 'Offer validator security metadata changed unexpectedly.' using errcode='P0001';
  end if;
end;
$bridge$;
commit;
