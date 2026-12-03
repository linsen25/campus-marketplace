-- All operations below run in a disposable test-only PostgreSQL instance.
do $$begin
 if has_table_privilege('authenticated','marketplace_private.content_reports','select') or has_function_privilege('anon','public.marketplace_submit_content_report(text,uuid,uuid,text,text,uuid)','execute') or not (select relrowsecurity from pg_class where oid='marketplace_private.content_reports'::regclass) then raise exception 'ACL regression'; end if;
 raise notice 'PASS unified private ACL'; end$$;
set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false);
do $$declare r jsonb; rr jsonb; begin
 r:=public.marketplace_submit_content_report('product','30000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000001','photo','','40000000-0000-4000-8000-000000000001');
 rr:=public.marketplace_submit_content_report('product','30000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000001','photo','','40000000-0000-4000-8000-000000000001');
 if r<>rr or r->>'outcome'<>'received' then raise exception 'retry regression'; end if;
 begin perform public.marketplace_submit_content_report('product','30000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000002','photo','','40000000-0000-4000-8000-000000000002');raise exception 'foreign photo accepted';exception when check_violation then null;end;
 begin perform public.marketplace_submit_content_report('review','50000000-0000-4000-8000-000000000002','80000000-0000-4000-8000-000000000003','comment','',null);raise exception 'hidden accepted';exception when check_violation then null;end;
 begin perform public.marketplace_submit_content_report('seller','10000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000004','avatar','',null);raise exception 'self accepted';exception when check_violation then null;end;
 begin perform public.marketplace_submit_content_report('shop','20000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000005','other','   ',null);raise exception 'empty other accepted';exception when check_violation then null;end;
 perform public.marketplace_submit_content_report('shop','20000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000006','logo','',null);
 perform public.marketplace_submit_content_report('seller','10000000-0000-4000-8000-000000000002','80000000-0000-4000-8000-000000000007','about','',null);
 perform public.marketplace_submit_content_report('review','50000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000008','photo','','70000000-0000-4000-8000-000000000001');
 perform public.marketplace_submit_content_report('product','30000000-0000-4000-8000-000000000002','80000000-0000-4000-8000-000000000009','description','',null);
 begin perform public.marketplace_submit_content_report('shop','20000000-0000-4000-8000-000000000002','80000000-0000-4000-8000-000000000010','description','',null);raise exception 'quota not enforced' using errcode='XX000';exception when raise_exception then if sqlerrm<>'Report limit reached.' then raise;end if;end;
 begin perform public.marketplace_list_content_reports('pending');raise exception 'ordinary reporter reads queue';exception when insufficient_privilege then null;end;
 raise notice 'PASS all four kinds, photo binding, visibility, self, other, retry and cross-kind quota';end$$;
reset role;
insert into marketplace_private.content_report_moderators(user_id) values ('10000000-0000-4000-8000-000000000002'),('10000000-0000-4000-8000-000000000010');
set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',false);
do $$begin if exists(select 1 from jsonb_array_elements(public.marketplace_list_content_reports('pending')) j where j->>'targetKind'='review') then raise exception 'conflicted review moderator';end if;end$$;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000010',false);
do $$declare q jsonb; id uuid;begin q:=public.marketplace_list_content_reports('pending');if jsonb_array_length(q)<>5 then raise exception 'queue count';end if;id:=(q->0->>'id')::uuid;perform public.marketplace_decide_content_report(id,'upheld','fixture decision');if jsonb_array_length(public.marketplace_list_content_reports('upheld'))<>1 then raise exception 'decision failed';end if;raise notice 'PASS unified moderation and conflicts';end$$;
reset role;
do $$begin if (select count(*) from marketplace_private.content_report_decisions)<>1 or (select status from public.listings where id='30000000-0000-4000-8000-000000000001')<>'available' then raise exception 'audit or no mutation regression';end if;raise notice 'PASS unified fixture';end$$;
