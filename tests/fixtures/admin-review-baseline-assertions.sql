-- Rollback-only regression on actual isolated review rows. No production writes.
do $acl$ declare f text; r text; begin
 if not (select relrowsecurity from pg_class where oid='marketplace_private.admin_review_actions'::regclass) then raise exception 'Review audit RLS missing';end if;
 foreach r in array array['anon','authenticated','service_role'] loop
  if has_table_privilege(r,'marketplace_private.admin_review_actions','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then raise exception 'Unexpected direct audit access';end if;
 end loop;
 foreach f in array array['public.marketplace_admin_reviews(text,text,integer,timestamptz,uuid)','public.marketplace_admin_set_review_status(uuid,uuid,text,text,text)','public.marketplace_admin_review_audit(integer,timestamptz,uuid)','public.marketplace_admin_review_photo_path(uuid,uuid,uuid)'] loop
  if not has_function_privilege('authenticated',f,'execute') or has_function_privilege('anon',f,'execute') or has_function_privilege('service_role',f,'execute') or not exists(select 1 from pg_proc where oid=to_regprocedure(f) and prosecdef and proconfig=array['search_path=""']::text[]) then raise exception 'Review authority ACL mismatch';end if;
 end loop;
end;$acl$;
create temp table uu_review_test on commit drop as
select r.id review_id,r.buyer_id,r.seller_id,r.subject_type,r.rating_units,r.comment,r.quick_tags,case when r.subject_type='resale_seller' then r.seller_id when r.subject_type='shop' then r.shop_id else r.listing_id end subject_id,p.id photo_id,p.object_path,a.id actor,gen_random_uuid() hide_cmd,gen_random_uuid() restore_cmd
from marketplace_private.reviews r join marketplace_private.review_photo_sets s on r.id in(s.service_review_id,s.product_review_id) join marketplace_private.review_photos p on p.order_id=s.order_id
join lateral(select u.id from auth.users u where u.email_confirmed_at is not null and u.id not in(r.buyer_id,r.seller_id) order by u.id limit 1)a on true
where r.moderation_status='visible' order by r.id,p.slot limit 1;
do $$begin if not exists(select 1 from uu_review_test) then raise exception 'No actual eligible review/photo/unrelated actor sample';end if;end$$;
grant select on uu_review_test to authenticated;
create temp table uu_review_before on commit drop as select public.marketplace_get_review_summary(subject_type,subject_id) summary from uu_review_test;
grant select on uu_review_before to authenticated;
set local role authenticated;
do $ordinary$ declare t record; begin
 select * into t from uu_review_test; perform set_config('request.jwt.claim.sub',t.actor::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',t.actor,'role','authenticated')::text,true);
 begin perform public.marketplace_admin_reviews('all','all',1,null,null);raise exception 'Ordinary user read admin reviews';exception when insufficient_privilege then null;end;
 begin perform public.marketplace_admin_set_review_status(t.review_id,t.hide_cmd,'visible','hidden','test');raise exception 'Ordinary user modified review';exception when insufficient_privilege then null;end;
 begin perform public.marketplace_admin_review_photo_path(t.review_id,t.photo_id,null);raise exception 'Ordinary user accessed hidden-photo authority';exception when insufficient_privilege then null;end;
end;$ordinary$;
reset role;
insert into marketplace_private.admin_members(user_id,role) select actor,'administrator' from uu_review_test;
set local role authenticated;
do $hide$ declare t record; b jsonb; a jsonb; receipt jsonb; again jsonb; p jsonb; n jsonb; ids uuid[]:=array[]::uuid[]; item jsonb; rounds int:=0; begin
 select * into t from uu_review_test;select summary into b from uu_review_before;
 p:=public.marketplace_admin_reviews('all','all',1,null,null);
 loop rounds:=rounds+1;if rounds>500 then raise exception 'Review page cap exceeded';end if;
 for item in select * from jsonb_array_elements(p->'rows') loop if (item->>'id')::uuid=any(ids) then raise exception 'Duplicate review page';end if;ids:=array_append(ids,(item->>'id')::uuid);end loop;
 n:=p->'next';exit when n='null'::jsonb;p:=public.marketplace_admin_reviews('all','all',1,(n->>'at')::timestamptz,(n->>'id')::uuid);end loop;
 if not t.review_id=any(ids) then raise exception 'Actual review missing from queue';end if;
 receipt:=public.marketplace_admin_set_review_status(t.review_id,t.hide_cmd,'visible','hidden','isolated review test');again:=public.marketplace_admin_set_review_status(t.review_id,t.hide_cmd,'visible','hidden','isolated review test');
 if receipt is distinct from again or receipt->>'status'<>'hidden' then raise exception 'Hide/idempotency failed';end if;
 begin perform public.marketplace_admin_set_review_status(t.review_id,gen_random_uuid(),'visible','hidden','stale');raise exception 'Stale write accepted';exception when unique_violation then null;end;
 a:=public.marketplace_get_review_summary(t.subject_type,t.subject_id);
 if (a->>'reviewCount')::int<>(b->>'reviewCount')::int-1 then raise exception 'Public count did not update';end if;
 if public.marketplace_admin_review_photo_path(t.review_id,t.photo_id,null) is distinct from t.object_path then raise exception 'Retained photo inaccessible';end if;
 if jsonb_array_length(public.marketplace_admin_review_audit(25,null,null)->'rows')<>1 then raise exception 'Missing audit record';end if;
end;$hide$;
reset role;
do $$declare t record;begin select * into t from uu_review_test;if public.marketplace_get_review_photo_path(t.review_id,t.photo_id) is not null then raise exception 'Public photo projection did not hide';end if;if not exists(select 1 from marketplace_private.reviews r where r.id=t.review_id and r.rating_units=t.rating_units and r.comment is not distinct from t.comment and r.quick_tags=t.quick_tags and r.moderation_status='hidden') then raise exception 'Original review changed';end if;end$$;
-- Create an authorized report against the same review after restoring, then hide again.
set local role authenticated;
do $restore$ declare t record;b jsonb;begin select * into t from uu_review_test;select summary into b from uu_review_before;perform public.marketplace_admin_set_review_status(t.review_id,t.restore_cmd,'hidden','visible','isolated restore test');if public.marketplace_get_review_summary(t.subject_type,t.subject_id) is distinct from b then raise exception 'Restore did not restore summary';end if;end;$restore$;
reset role;
create temp table uu_review_report on commit drop as select null::uuid report_id;
grant select,update on uu_review_report to authenticated;
set local role authenticated;
do $report$ declare t record; got jsonb;begin select * into t from uu_review_test;perform set_config('request.jwt.claim.sub',t.seller_id::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',t.seller_id,'role','authenticated')::text,true);got:=public.marketplace_submit_content_report('review',t.review_id,gen_random_uuid(),'photo','',t.photo_id);update uu_review_report set report_id=(got->>'reportId')::uuid;end;$report$;
reset role;
set local role authenticated;
do $again$ declare t record;begin select * into t from uu_review_test;perform set_config('request.jwt.claim.sub',t.actor::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',t.actor,'role','authenticated')::text,true);perform public.marketplace_admin_set_review_status(t.review_id,gen_random_uuid(),'visible','hidden','isolated report evidence test');end;$again$;
reset role;
delete from marketplace_private.admin_members where user_id in(select actor from uu_review_test);
insert into marketplace_private.content_report_moderators(user_id) select actor from uu_review_test;
set local role authenticated;
do $moderator$ declare t record;rid uuid;begin select * into t from uu_review_test;select report_id into rid from uu_review_report;if public.marketplace_admin_review_photo_path(t.review_id,t.photo_id,rid) is distinct from t.object_path then raise exception 'Reported hidden photo not accessible';end if;begin perform public.marketplace_admin_review_photo_path(t.review_id,t.photo_id,null);raise exception 'Moderator arbitrary photo access';exception when insufficient_privilege then null;end;begin perform public.marketplace_admin_review_photo_path(t.review_id,t.photo_id,gen_random_uuid());raise exception 'Moderator unrelated report access';exception when insufficient_privilege then null;end;begin perform public.marketplace_admin_set_review_status(t.review_id,gen_random_uuid(),'hidden','visible','unauthorized');raise exception 'Moderator modified review';exception when insufficient_privilege then null;end;end;$moderator$;
reset role;
delete from marketplace_private.content_report_moderators where user_id in(select actor from uu_review_test);
insert into marketplace_private.admin_members(user_id,role) select actor,'auditor' from uu_review_test;
set local role authenticated;
do $$begin if jsonb_array_length(public.marketplace_admin_review_audit(25,null,null)->'rows')<>3 then raise exception 'Review audit missing transitions';end if;begin perform public.marketplace_admin_reviews('all','all',1,null,null);raise exception 'Auditor read moderation queue';exception when insufficient_privilege then null;end;end$$;
reset role;
-- Even administrator cannot modify own review or own transaction.
insert into marketplace_private.admin_members(user_id,role) select buyer_id,'administrator' from uu_review_test;
set local role authenticated;
do $$declare t record;begin select * into t from uu_review_test;perform set_config('request.jwt.claim.sub',t.buyer_id::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',t.buyer_id,'role','authenticated')::text,true);begin perform public.marketplace_admin_set_review_status(t.review_id,gen_random_uuid(),'hidden','visible','conflict');raise exception 'Self moderation accepted';exception when insufficient_privilege then null;end;end$$;
reset role;
select 'PASS actual review list/pagination, role and self conflict, hide/retry/restore, public rating count, private report photo and immutable audit';
rollback;
select to_regclass('marketplace_private.admin_review_actions') is null and to_regclass('marketplace_private.admin_members') is null and to_regclass('marketplace_private.content_reports') is null and md5(pg_get_functiondef(to_regprocedure('public.marketplace_get_public_reviews(text,uuid,integer,timestamptz,uuid)'))) = :'before_hash' as rollback_ok \gset
\if :rollback_ok
select 'PASS rollback verified';
\else
select 1/0;
\endif
