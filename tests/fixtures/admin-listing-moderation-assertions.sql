-- Run only against the disposable local clone after the report/admin and listing-moderation migrations.
-- It rolls back all synthetic report, admin and notification records.
begin;
-- The full migration replay deliberately begins with no business records.  Seed
-- only a minimal, valid disposable market graph through the normal publication
-- boundary; no trigger, RLS policy, or production object is bypassed.
insert into auth.users(id,email,email_confirmed_at,role,raw_user_meta_data) values
 ('10000000-0000-4000-8000-000000000101','listing-owner@example.invalid',clock_timestamp(),'authenticated','{"username":"listing_owner"}'),
 ('10000000-0000-4000-8000-000000000102','shop-owner@example.invalid',clock_timestamp(),'authenticated','{"username":"shop_owner"}'),
 ('10000000-0000-4000-8000-000000000103','buyer@example.invalid',clock_timestamp(),'authenticated','{"username":"fixture_buyer"}'),
 ('10000000-0000-4000-8000-000000000104','reporter@example.invalid',clock_timestamp(),'authenticated','{"username":"fixture_reporter"}'),
 ('10000000-0000-4000-8000-000000000105','administrator@example.invalid',clock_timestamp(),'authenticated','{"username":"fixture_admin"}');

insert into marketplace_private.shop_applications(owner_id,status,created_at,updated_at)
 values('10000000-0000-4000-8000-000000000102','approved',clock_timestamp(),clock_timestamp());
insert into public.shops(id,owner_id,name,category,description)
 values('20000000-0000-4000-8000-000000000102','10000000-0000-4000-8000-000000000102','Fixture Shop','Home & Living','Disposable Shop moderation fixture.');
update public.profiles
   set username=case id
     when '10000000-0000-4000-8000-000000000101'::uuid then 'listing_owner'
     when '10000000-0000-4000-8000-000000000102'::uuid then 'shop_owner'
     when '10000000-0000-4000-8000-000000000103'::uuid then 'fixture_buyer'
     when '10000000-0000-4000-8000-000000000104'::uuid then 'fixture_reporter'
     when '10000000-0000-4000-8000-000000000105'::uuid then 'fixture_admin'
   end
 where id in ('10000000-0000-4000-8000-000000000101','10000000-0000-4000-8000-000000000102','10000000-0000-4000-8000-000000000103','10000000-0000-4000-8000-000000000104','10000000-0000-4000-8000-000000000105');

insert into public.listings(id,seller_id,title,description,price_cents,currency,category,condition,pickup_area,status,expected_image_count,preferred_payment_mode,preferred_fulfillment,preferred_delivery_method,estimated_delivery_fee_cents,listing_channel)
 values
 ('30000000-0000-4000-8000-000000000101','10000000-0000-4000-8000-000000000101','Removable resale fixture','Disposable moderation fixture.',1000,'CAD','Home & Dorm','good','Fixture area','available',1,'uu_pay','DELIVERY','courier',0,'resale'),
 ('30000000-0000-4000-8000-000000000102','10000000-0000-4000-8000-000000000102','Removable shop fixture','Disposable Shop moderation fixture.',1200,'CAD','Home & Dorm','new','Fixture area','available',1,'uu_pay','DELIVERY','courier',0,'shop'),
 ('30000000-0000-4000-8000-000000000103','10000000-0000-4000-8000-000000000101','Active offer fixture','Disposable active offer fixture.',1300,'CAD','Home & Dorm','good','Fixture area','available',1,'uu_pay','DELIVERY','courier',0,'resale'),
 ('30000000-0000-4000-8000-000000000105','10000000-0000-4000-8000-000000000102','Same Shop owner resale fixture','Disposable resale fixture.',1400,'CAD','Home & Dorm','good','Fixture area','available',1,'uu_pay','DELIVERY','courier',0,'resale');
insert into storage.objects(id,bucket_id,name,owner,metadata) values
 ('40000000-0000-4000-8000-000000000101','listing-images-private','10000000-0000-4000-8000-000000000101/30000000-0000-4000-8000-000000000101/50000000-0000-4000-8000-000000000101','10000000-0000-4000-8000-000000000101','{"mimetype":"image/webp","size":"1"}'),
 ('40000000-0000-4000-8000-000000000102','listing-images-private','10000000-0000-4000-8000-000000000102/30000000-0000-4000-8000-000000000102/50000000-0000-4000-8000-000000000102','10000000-0000-4000-8000-000000000102','{"mimetype":"image/webp","size":"1"}'),
 ('40000000-0000-4000-8000-000000000103','listing-images-private','10000000-0000-4000-8000-000000000101/30000000-0000-4000-8000-000000000103/50000000-0000-4000-8000-000000000103','10000000-0000-4000-8000-000000000101','{"mimetype":"image/webp","size":"1"}'),
 ('40000000-0000-4000-8000-000000000105','listing-images-private','10000000-0000-4000-8000-000000000102/30000000-0000-4000-8000-000000000105/50000000-0000-4000-8000-000000000105','10000000-0000-4000-8000-000000000102','{"mimetype":"image/webp","size":"1"}');
insert into public.listing_images(id,listing_id,owner_id,slot,ready,storage_bucket) values
 ('50000000-0000-4000-8000-000000000101','30000000-0000-4000-8000-000000000101','10000000-0000-4000-8000-000000000101',1,true,'listing-images'),
 ('50000000-0000-4000-8000-000000000102','30000000-0000-4000-8000-000000000102','10000000-0000-4000-8000-000000000102',1,true,'listing-images'),
 ('50000000-0000-4000-8000-000000000103','30000000-0000-4000-8000-000000000103','10000000-0000-4000-8000-000000000101',1,true,'listing-images'),
 ('50000000-0000-4000-8000-000000000105','30000000-0000-4000-8000-000000000105','10000000-0000-4000-8000-000000000102',1,true,'listing-images');
do $fn$
declare image_manifest jsonb;
begin
  select jsonb_agg(jsonb_build_object('listing',l.id,'expected',l.expected_image_count,'actual',(select count(*) from public.listing_images i where i.listing_id=l.id),'images',(select jsonb_agg(jsonb_build_object('image',i.id,'ready',i.ready,'bucket',i.storage_bucket,'path',i.path,'objectFound',o.id is not null,'mime',o.metadata->>'mimetype','size',o.metadata->>'size')) from public.listing_images i left join storage.objects o on o.bucket_id=i.storage_bucket and o.name=i.path where i.listing_id=l.id)))
  into image_manifest
  from public.listings l
  where l.id in ('30000000-0000-4000-8000-000000000101','30000000-0000-4000-8000-000000000102','30000000-0000-4000-8000-000000000103');
  if exists (
    select 1 from public.listings l
    where l.id in ('30000000-0000-4000-8000-000000000101','30000000-0000-4000-8000-000000000102','30000000-0000-4000-8000-000000000103')
      and (l.expected_image_count<>(select count(*) from public.listing_images i where i.listing_id=l.id)
           or exists(select 1 from public.listing_images i left join storage.objects o on o.bucket_id=i.storage_bucket and o.name=i.path where i.listing_id=l.id and (not i.ready or o.id is null or o.metadata->>'mimetype' not in ('image/jpeg','image/png','image/webp') or coalesce((o.metadata->>'size')::bigint,0) not between 1 and 3145728)))
  ) then raise exception 'Fixture image manifest invalid: %', image_manifest; end if;
end;
$fn$;
insert into marketplace_private.shop_inventory(listing_id,shop_id,owner_id,on_hand_quantity,reserved_quantity,low_stock_threshold)
 values('30000000-0000-4000-8000-000000000102','20000000-0000-4000-8000-000000000102','10000000-0000-4000-8000-000000000102',1,0,0);
update public.listings set published_at=clock_timestamp() where id in ('30000000-0000-4000-8000-000000000101','30000000-0000-4000-8000-000000000102','30000000-0000-4000-8000-000000000103','30000000-0000-4000-8000-000000000105');
-- The conversation identity trigger deliberately requires the real buyer actor;
-- use that authenticated fixture identity rather than bypassing the guard.
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000103',true);
insert into public.conversations(id,listing_origin_id,listing_id,buyer_id,seller_id,listing_title_snapshot,listing_price_cents_snapshot,listing_currency_snapshot,listing_category_snapshot,listing_channel_snapshot)
 values('60000000-0000-4000-8000-000000000101','30000000-0000-4000-8000-000000000103','30000000-0000-4000-8000-000000000103','10000000-0000-4000-8000-000000000103','10000000-0000-4000-8000-000000000101','Active offer fixture',1300,'CAD','Home & Dorm','resale');
-- Match the private command that the production Offer RPC creates before the
-- immutable V2 request row. The FK is intentionally deferred by the schema.
insert into marketplace_private.offer_commands(actor_key,action,idempotency_key,input_digest,offer_id)
 values('10000000-0000-4000-8000-000000000103','create','00000000-0000-4000-8000-000000000401','fixture-command-digest','70000000-0000-4000-8000-000000000101');
insert into public.order_requests(id,conversation_id,listing_id,listing_origin_id,buyer_id,seller_id,buyer_origin_id,seller_origin_id,buyer_username_snapshot,seller_username_snapshot,listing_title_snapshot,listing_description_snapshot,listing_category_snapshot,listing_price_cents_snapshot,listing_currency_snapshot,listing_media_snapshot,item_amount_cents,currency,fulfillment_type,shipping_cost_mode,shipping_amount_cents,protocol_version,sender_user_id,recipient_user_id,listing_material_hash_at_offer)
 values('70000000-0000-4000-8000-000000000101','60000000-0000-4000-8000-000000000101','30000000-0000-4000-8000-000000000103','30000000-0000-4000-8000-000000000103','10000000-0000-4000-8000-000000000103','10000000-0000-4000-8000-000000000101','10000000-0000-4000-8000-000000000103','10000000-0000-4000-8000-000000000101','fixture_buyer','listing_owner','Active offer fixture','Disposable active offer fixture.','Home & Dorm',1300,'CAD','[]'::jsonb,1300,'CAD','shipping','included',0,2,'10000000-0000-4000-8000-000000000103','10000000-0000-4000-8000-000000000101',repeat('a',64));

do $fn$
declare
  removable public.listings;
  shop_listing public.listings;
  active_offer_listing public.listings;
  administrator uuid;
  reporter uuid;
  remove_report uuid := '00000000-0000-4000-8000-000000000101';
  active_report uuid := '00000000-0000-4000-8000-000000000102';
  shop_report uuid := '00000000-0000-4000-8000-000000000103';
  remove_action uuid := '00000000-0000-4000-8000-000000000201';
  restore_action uuid := '00000000-0000-4000-8000-000000000202';
  shop_remove_action uuid := '00000000-0000-4000-8000-000000000203';
  shop_restore_action uuid := '00000000-0000-4000-8000-000000000204';
  blocked_offer_action uuid := '00000000-0000-4000-8000-000000000205';
  result jsonb;
begin
  select * into removable from public.listings l
   where l.id='30000000-0000-4000-8000-000000000101' and l.listing_channel='resale' and l.status='available' and l.published_at is not null
     and not exists(select 1 from public.order_requests r where r.listing_id=l.id and r.protocol_version=2 and r.status='active')
     and not exists(select 1 from public.orders o where o.listing_id=l.id and (o.holds_listing or o.lifecycle_status='open'))
   order by l.created_at limit 1;
  if removable.id is null then raise exception 'Fixture needs one removable published listing'; end if;
  select * into shop_listing from public.listings l
   where l.id='30000000-0000-4000-8000-000000000102' and l.listing_channel='shop' and l.status='available' and l.published_at is not null and l.archived_at is null
     and marketplace_private.public_shop_eligibility(l.seller_id) is not null
     and exists(select 1 from marketplace_private.shop_inventory i where i.listing_id=l.id and i.on_hand_quantity-i.reserved_quantity>=1)
     and not exists(select 1 from public.order_requests r where r.listing_id=l.id and r.protocol_version=2 and r.status='active')
     and not exists(select 1 from public.orders o where o.listing_id=l.id and (o.holds_listing or o.lifecycle_status='open'))
   order by l.created_at limit 1;
  if shop_listing.id is null then raise exception 'Fixture needs one removable public Shop listing'; end if;
  select * into active_offer_listing from public.listings l where l.id='30000000-0000-4000-8000-000000000103' and l.status='available' and l.published_at is not null
    and exists(select 1 from public.order_requests r where r.listing_id=l.id and r.protocol_version=2 and r.status='active') limit 1;
  if active_offer_listing.id is null then raise exception 'Fixture needs one listing with an active V2 Offer'; end if;
  select p.id into administrator from public.profiles p join auth.users u on u.id=p.id where p.id not in(removable.seller_id,shop_listing.seller_id,active_offer_listing.seller_id) order by p.created_at limit 1;
  select p.id into reporter from public.profiles p join auth.users u on u.id=p.id where p.id not in(removable.seller_id,shop_listing.seller_id,active_offer_listing.seller_id,administrator) order by p.created_at limit 1;
  if administrator is null or reporter is null then raise exception 'Fixture needs distinct authenticated profiles'; end if;
  insert into marketplace_private.admin_members(user_id,role) values(administrator,'administrator') on conflict(user_id) do update set role=excluded.role;
  insert into marketplace_private.content_report_moderators(user_id) values(administrator) on conflict do nothing;
  insert into marketplace_private.content_reports(id,target_id,target_owner_id,target_name,reporter_id,action_id,reason,details,status,target_kind)
    values(remove_report,removable.id,removable.seller_id,removable.title,reporter,'00000000-0000-4000-8000-000000000301','other','fixture', 'upheld','product'),
          (active_report,active_offer_listing.id,active_offer_listing.seller_id,active_offer_listing.title,reporter,'00000000-0000-4000-8000-000000000302','other','fixture', 'upheld','product');
  insert into marketplace_private.content_reports(id,target_id,target_owner_id,target_name,reporter_id,action_id,reason,details,status,target_kind)
    values(shop_report,shop_listing.id,shop_listing.seller_id,shop_listing.title,reporter,'00000000-0000-4000-8000-000000000303','other','fixture', 'upheld','product');
  insert into marketplace_private.content_report_decisions(report_id,moderator_id,decision,note) values(remove_report,administrator,'upheld','Fixture decision'),(active_report,administrator,'upheld','Fixture decision'),(shop_report,administrator,'upheld','Fixture decision');
  perform set_config('request.jwt.claim.sub',administrator::text,true);
  result:=public.marketplace_admin_moderation_reports('product',removable.id,1,null,null);
  if jsonb_array_length(result->'rows')<>1 or result->'rows'->0->>'id' is distinct from remove_report::text or result->>'targetId' is distinct from removable.id::text or result->'next' <> 'null'::jsonb then raise exception 'Directory report binding mismatch'; end if;
  result:=public.marketplace_admin_moderation_reports('product',removable.id,1,(result->'rows'->0->>'decidedAt')::timestamptz,remove_report);
  if jsonb_array_length(result->'rows')<>0 then raise exception 'Directory cursor repeated report'; end if;
  result:=public.marketplace_admin_listing_moderation_status(remove_report);
  if result->>'status'<>'active' or result->>'canRemove'<>'true' then raise exception 'Expected removable active listing, got %',result; end if;
  result:=public.marketplace_admin_moderate_listing(remove_report,remove_action,'remove','Fixture removal reason');
  if result->>'status'<>'removed' or result->>'canRestore'<>'true' then raise exception 'Removal result mismatch: %',result; end if;
  if (select status from public.listings where id=removable.id)<>'moderated' then raise exception 'Listing was not removed'; end if;
  if not exists(select 1 from jsonb_array_elements(public.marketplace_admin_directory('listings',removable.id::text,25,null,null)->'rows') j where j->>'id'=removable.id::text and j->>'moderationStatus'='removed') then raise exception 'Listing directory state mismatch'; end if;
  if not exists(select 1 from marketplace_private.admin_listing_moderation_states where listing_id=removable.id and state='removed') then raise exception 'Moderation state missing'; end if;
  if not exists(select 1 from marketplace_private.admin_listing_moderation_actions where action_id=remove_action and actor_id=administrator and action='remove') then raise exception 'Removal audit missing'; end if;
  result:=public.marketplace_admin_moderate_listing(remove_report,remove_action,'remove','Fixture removal reason');
  if result->>'status'<>'removed' or (select count(*) from marketplace_private.admin_listing_moderation_actions where action_id=remove_action)<>1 then raise exception 'Removal idempotency failed'; end if;
  perform set_config('request.jwt.claim.sub',removable.seller_id::text,true);
  begin
    update public.listings set status='available' where id=removable.id;
    raise exception 'Seller restored removed listing';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claim.sub',administrator::text,true);
  result:=public.marketplace_admin_moderate_listing(remove_report,restore_action,'restore','Fixture restoration reason');
  if result->>'status'<>'active' or (select status from public.listings where id=removable.id)<>'available' then raise exception 'Restore result mismatch: %',result; end if;
  result:=public.marketplace_admin_moderate_listing(shop_report,shop_remove_action,'remove','Fixture Shop removal reason');
  if result->>'status'<>'removed' or (select status from public.listings where id=shop_listing.id)<>'moderated' then raise exception 'Shop removal mismatch: %',result; end if;
  result:=public.marketplace_admin_moderate_listing(shop_report,shop_restore_action,'restore','Fixture Shop restoration reason');
  if result->>'status'<>'active' or (select status from public.listings where id=shop_listing.id)<>'available' then raise exception 'Shop restore mismatch: %',result; end if;
  result:=public.marketplace_admin_listing_moderation_status(active_report);
  if result->>'canRemove' is distinct from 'false' or result->>'blockReason' is distinct from 'active_offer_exists' then
    raise exception 'Active Offer status guard mismatch: %',result;
  end if;
  if exists(select 1 from marketplace_private.admin_listing_moderation_actions where action_id=blocked_offer_action) then
    raise exception 'Blocked Offer test must use a fresh action ID';
  end if;
  begin
    perform public.marketplace_admin_moderate_listing(active_report,blocked_offer_action,'remove','Must not cancel active offers');
    raise exception 'Active Offer was not protected';
  exception when unique_violation then
    if sqlerrm is distinct from 'Listing cannot be removed: active_offer_exists' then raise; end if;
  end;
  if (select status from public.listings where id=active_offer_listing.id)<>'available'
    or not exists(select 1 from public.order_requests where listing_id=active_offer_listing.id and protocol_version=2 and status='active')
    or exists(select 1 from marketplace_private.admin_listing_moderation_actions where action_id=blocked_offer_action) then
    raise exception 'Active Offer or Listing changed, or blocked action recorded';
  end if;
  if not exists(select 1 from marketplace_private.notification_events e where e.source_key='listing-moderation:'||removable.id::text||':'||remove_action::text)
     or not exists(select 1 from marketplace_private.notification_events e where e.source_key='listing-moderation:'||removable.id::text||':'||restore_action::text) then raise exception 'Owner notifications missing'; end if;
  if not exists(select 1 from pg_policies p where p.schemaname='public' and p.tablename='listings' and p.policyname='listings_public_read' and p.qual like '%status = ''available''%') then raise exception 'Public listing policy no longer excludes moderated listings'; end if;
end;
$fn$;

do $fn$
declare administrator uuid; reporter uuid:='10000000-0000-4000-8000-000000000104'; shop_owner uuid:='10000000-0000-4000-8000-000000000102'; resale_owner uuid:='10000000-0000-4000-8000-000000000101'; shop_report uuid:='00000000-0000-4000-8000-000000000401'; seller_report uuid:='00000000-0000-4000-8000-000000000402'; result jsonb;
begin
 select user_id into administrator from marketplace_private.admin_members where role='administrator' order by user_id limit 1;
 if administrator is null then raise exception 'Fixture administrator missing'; end if;
 insert into marketplace_private.content_reports(id,target_id,target_owner_id,target_name,reporter_id,action_id,reason,details,status,target_kind)
 values(shop_report,'20000000-0000-4000-8000-000000000102',shop_owner,'Fixture Shop',reporter,'00000000-0000-4000-8000-000000000403','other','fixture','upheld','shop'),
       (seller_report,resale_owner,resale_owner,'listing_owner',reporter,'00000000-0000-4000-8000-000000000404','other','fixture','upheld','seller');
 insert into marketplace_private.content_report_decisions(report_id,moderator_id,decision,note) values(shop_report,administrator,'upheld','Fixture decision'),(seller_report,administrator,'upheld','Fixture decision');
 perform set_config('request.jwt.claim.sub',administrator::text,true);
 result:=public.marketplace_admin_moderation_reports('shop','20000000-0000-4000-8000-000000000102',25,null,null);
 if jsonb_array_length(result->'rows')<>1 or result->'rows'->0->>'id' is distinct from shop_report::text then raise exception 'Shop report binding mismatch'; end if;
 result:=public.marketplace_admin_moderation_reports('seller',resale_owner,25,null,null);
 if jsonb_array_length(result->'rows')<>1 or result->'rows'->0->>'id' is distinct from seller_report::text then raise exception 'Seller report binding mismatch'; end if;
 result:=public.marketplace_admin_subject_moderation_status(shop_report);
 if result->>'status'<>'active' or result->>'canRestrict'<>'true' then raise exception 'Shop should be pausable: %',result; end if;
 result:=public.marketplace_admin_moderate_subject(shop_report,'00000000-0000-4000-8000-000000000405','pause','Fixture Shop pause');
 if result->>'status'<>'paused' or marketplace_private.public_shop_eligibility(shop_owner) is not null or not marketplace_private.is_shop_approved(shop_owner) then raise exception 'Shop pause must be independent of membership: %',result; end if;
 if not exists(select 1 from jsonb_array_elements(public.marketplace_admin_directory('shops','Fixture Shop',25,null,null)->'rows') j where j->>'id'='20000000-0000-4000-8000-000000000102' and j->>'moderationStatus'='paused') then raise exception 'Shop directory state mismatch'; end if;
 if not exists(select 1 from public.listings where id='30000000-0000-4000-8000-000000000105' and seller_id=shop_owner and listing_channel='resale' and status='available' and published_at is not null) then raise exception 'Shop pause affected same-owner Resale listing'; end if;
 if (public.marketplace_public_shop_products(jsonb_build_object('id','30000000-0000-4000-8000-000000000102'))->>'state') is distinct from 'unavailable' then raise exception 'Paused Shop product projection still available'; end if;
 if public.marketplace_public_shop_image('50000000-0000-4000-8000-000000000102') is not null then raise exception 'Paused Shop image projection still available'; end if;
 begin
  perform public.marketplace_admin_moderate_subject(shop_report,'00000000-0000-4000-8000-000000000415','pause','Duplicate pause');
  raise exception 'Repeated pause accepted';
 exception when unique_violation then if sqlerrm <> 'Shop is already paused.' then raise; end if; end;
 begin
  perform public.marketplace_admin_moderate_subject(shop_report,'00000000-0000-4000-8000-000000000416',null,'Null action');
  raise exception 'Null action accepted';
 exception when check_violation then if sqlerrm <> 'Invalid subject moderation request.' then raise; end if; end;
 result:=public.marketplace_admin_moderate_subject(shop_report,'00000000-0000-4000-8000-000000000405','pause','Fixture Shop pause');
 if result->>'status'<>'paused' or (select count(*) from marketplace_private.admin_subject_moderation_actions where action_id='00000000-0000-4000-8000-000000000405')<>1 then raise exception 'Shop pause idempotency failed'; end if;
 result:=public.marketplace_admin_moderate_subject(shop_report,'00000000-0000-4000-8000-000000000406','resume','Fixture Shop resume');
 if result->>'status'<>'active' or marketplace_private.public_shop_eligibility(shop_owner) is null then raise exception 'Shop resume failed: %',result; end if;
 result:=public.marketplace_admin_moderate_subject(seller_report,'00000000-0000-4000-8000-000000000407','restrict','Fixture transaction restriction');
 if result->>'status'<>'restricted' or not marketplace_private.admin_transaction_restricted(resale_owner) then raise exception 'Seller restriction failed: %',result; end if;
 if not exists(select 1 from jsonb_array_elements(public.marketplace_admin_directory('users',resale_owner::text,25,null,null)->'rows') j where j->>'id'=resale_owner::text and j->>'moderationStatus'='restricted') then raise exception 'User directory state mismatch'; end if;
 begin
  perform public.marketplace_admin_moderate_subject(seller_report,'00000000-0000-4000-8000-000000000417','restrict','Duplicate restriction');
  raise exception 'Repeated restriction accepted';
 exception when unique_violation then if sqlerrm <> 'Seller is already restricted.' then raise; end if; end;
 begin
  insert into public.listings(id,seller_id,title,description,price_cents,currency,category,condition,pickup_area,status,expected_image_count,preferred_payment_mode,preferred_fulfillment,preferred_delivery_method,estimated_delivery_fee_cents,listing_channel) values('30000000-0000-4000-8000-000000000104',resale_owner,'Blocked','x',100,'CAD','Home & Dorm','good','Fixture','available',1,'uu_pay','DELIVERY','courier',0,'resale');
  raise exception 'Restricted seller published a Listing';
 exception when insufficient_privilege then null;
 end;
 perform set_config('request.jwt.claim.sub',resale_owner::text,true);
 begin
  update public.listings set title='Restricted edit must fail' where id='30000000-0000-4000-8000-000000000101';
  raise exception 'Restricted seller edited a Listing';
 exception when insufficient_privilege then null;
 end;
 perform set_config('request.jwt.claim.sub',administrator::text,true);
 result:=public.marketplace_admin_moderate_subject(seller_report,'00000000-0000-4000-8000-000000000408','restore','Fixture transaction restoration');
 if result->>'status'<>'active' or marketplace_private.admin_transaction_restricted(resale_owner) then raise exception 'Seller restoration failed: %',result; end if;
 perform set_config('request.jwt.claim.sub',reporter::text,true);
 begin
  perform public.marketplace_admin_moderate_subject(shop_report,'00000000-0000-4000-8000-000000000409','pause','Unauthorized');
  raise exception 'Non-admin subject moderation allowed';
 exception when insufficient_privilege then null;
 end;
end;
$fn$;

do $fn$
begin
  if not has_function_privilege('uu_admin_operator','public.marketplace_admin_moderate_listing(uuid,uuid,text,text)','execute')
    or has_function_privilege('authenticated','public.marketplace_admin_moderate_listing(uuid,uuid,text,text)','execute')
    or has_function_privilege('anon','public.marketplace_admin_moderate_listing(uuid,uuid,text,text)','execute') then
    raise exception 'Moderation RPC ACL mismatch';
  end if;
  if not has_function_privilege('uu_admin_operator','public.marketplace_admin_moderate_subject(uuid,uuid,text,text)','execute')
    or has_function_privilege('authenticated','public.marketplace_admin_moderate_subject(uuid,uuid,text,text)','execute')
    or has_function_privilege('anon','public.marketplace_admin_moderate_subject(uuid,uuid,text,text)','execute') then
    raise exception 'Subject moderation RPC ACL mismatch';
  end if;
  if not has_function_privilege('uu_admin_operator','public.marketplace_admin_moderation_reports(text,uuid,integer,timestamptz,uuid)','execute') or has_function_privilege('authenticated','public.marketplace_admin_moderation_reports(text,uuid,integer,timestamptz,uuid)','execute') or has_function_privilege('anon','public.marketplace_admin_moderation_reports(text,uuid,integer,timestamptz,uuid)','execute') then raise exception 'Directory report RPC ACL mismatch'; end if;
  if position('admin_subject_moderation_actions' in pg_get_functiondef('public.marketplace_admin_report_audit(integer,timestamptz,uuid)'::regprocedure))=0 then
    raise exception 'Subject moderation actions are absent from the Admin audit projection';
  end if;
end;
$fn$;
-- Exercise the new read RPC using the actual admin role and grant revocation.
select set_config('request.jwt.claim.sub',(select user_id::text from marketplace_private.admin_members where role='administrator' order by user_id limit 1),true);
set local role uu_admin_operator;
do $fn$
begin
 if jsonb_array_length(public.marketplace_admin_moderation_reports('product','30000000-0000-4000-8000-000000000101',25,null,null)->'rows')<>1 then raise exception 'Admin-role report selector failed'; end if;
end;$fn$;
reset role;
delete from marketplace_private.content_report_moderators where user_id=auth.uid();
set local role uu_admin_operator;
do $fn$
begin
 begin
  perform public.marketplace_admin_moderation_reports('product','30000000-0000-4000-8000-000000000101',25,null,null);
  raise exception 'Revoked report grant was accepted';
 exception when insufficient_privilege then null; end;
end;$fn$;
reset role;
-- Exercise public RLS using the actual ordinary database role, not only a JWT under postgres.
select set_config('request.jwt.claim.sub','',true);
set local role anon;
do $fn$
begin
 if not exists(select 1 from public.listings where id='30000000-0000-4000-8000-000000000105') then raise exception 'Anonymous Resale read broken'; end if;
 if exists(select 1 from public.listings where id='30000000-0000-4000-8000-000000000102') then raise exception 'Anonymous direct Shop table visibility widened'; end if;
 if not exists(select 1 from public.listing_images where id='50000000-0000-4000-8000-000000000105') then raise exception 'Anonymous Resale image metadata read broken'; end if;
 if exists(select 1 from public.listing_images where id='50000000-0000-4000-8000-000000000102') then raise exception 'Anonymous direct Shop image visibility widened'; end if;
end;$fn$;
reset role;
rollback;
