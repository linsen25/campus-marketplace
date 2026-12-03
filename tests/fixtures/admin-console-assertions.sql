-- Synthetic rows for pagination/permissions in a disposable DB only.
insert into marketplace_private.admin_members(user_id,role) values
 ('10000000-0000-4000-8000-000000000010','administrator'),
 ('10000000-0000-4000-8000-000000000011','auditor'),
 ('10000000-0000-4000-8000-000000000012','administrator'),
 ('10000000-0000-4000-8000-000000000004','administrator');
-- Preserve the actual 5 submissions and decision from the prior fixture; add historical rows with tied timestamps.
insert into marketplace_private.content_reports(target_kind,target_id,target_owner_id,target_name,reporter_id,action_id,reason,details,status,created_at)
select 'shop',gen_random_uuid(),'10000000-0000-4000-8000-000000000002','Synthetic pagination item', '10000000-0000-4000-8000-000000000001',gen_random_uuid(),'fraud','','pending','2026-01-01T00:00:00Z'::timestamptz from generate_series(1,55);
do $$declare r text; f text; begin
 foreach r in array array['anon','authenticated','service_role'] loop
  if has_table_privilege(r,'marketplace_private.admin_members','SELECT,INSERT,UPDATE,DELETE') then raise exception 'Direct membership access';end if;
 end loop;
 if not (select relrowsecurity from pg_class where oid='marketplace_private.admin_members'::regclass) then raise exception 'Missing RLS';end if;
 foreach f in array array['public.marketplace_admin_overview()','public.marketplace_admin_reports(text,text,integer,timestamptz,uuid)','public.marketplace_admin_report_audit(integer,timestamptz,uuid)'] loop
  if has_function_privilege('anon',f,'execute') or has_function_privilege('service_role',f,'execute') or not has_function_privilege('authenticated',f,'execute') then raise exception 'RPC ACL';end if;
 end loop;
 raise notice 'PASS admin ACL and private membership';
end$$;
set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false);
do $$begin begin perform public.marketplace_admin_overview();raise exception 'ordinary user entered admin';exception when insufficient_privilege then null;end;end$$;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000004',false);
do $$begin begin perform public.marketplace_admin_overview();raise exception 'unverified admin allowed';exception when insufficient_privilege then null;end;end$$;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000012',false);
do $$declare v jsonb;begin v:=public.marketplace_admin_overview();if v->'platform'->>'profiles'<>'15' or v->'access'->>'reports'<>'false' then raise exception 'administrator role wrong';end if;begin perform public.marketplace_admin_reports('pending','all',25,null,null);raise exception 'admin bypassed moderator whitelist';exception when insufficient_privilege then null;end;end$$;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000011',false);
do $$declare v jsonb;begin v:=public.marketplace_admin_overview();if v->'access'->>'audit'<>'true' or v->'platform'<>'null'::jsonb then raise exception 'auditor role wrong';end if;if jsonb_array_length(public.marketplace_admin_report_audit(25,null,null)->'rows')<>1 then raise exception 'audit count';end if;begin perform public.marketplace_admin_reports('pending','all',25,null,null);raise exception 'auditor entered queue';exception when insufficient_privilege then null;end;end$$;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',false);
do $$declare v jsonb;begin v:=public.marketplace_admin_reports('pending','all',50,null,null);if jsonb_array_length(v->'rows')>1 or exists(select 1 from jsonb_array_elements(v->'rows') j where j->>'targetKind'='review') then raise exception 'conflict leaked';end if;begin perform public.marketplace_admin_report_audit(25,null,null);raise exception 'moderator got audit';exception when insufficient_privilege then null;end;end$$;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000010',false);
do $$declare v jsonb; n jsonb; a jsonb; all_ids uuid[]:=array[]::uuid[]; item jsonb; i int:=0; expected int; begin
 expected:=(public.marketplace_admin_overview()->'reports'->>'pending')::int;
 if expected<>59 then raise exception 'incorrect counts %',expected;end if;
 v:=public.marketplace_admin_reports('pending','all',25,null,null);
 loop
  i:=i+1;if i>4 then raise exception 'cursor loop';end if;
  for item in select * from jsonb_array_elements(v->'rows') loop
   if (item->>'id')::uuid=any(all_ids) or item ? 'reporter_id' or item ? 'target_owner_id' then raise exception 'duplicate or private ID';end if;
   all_ids:=array_append(all_ids,(item->>'id')::uuid);
  end loop;
  n:=v->'next';exit when n='null'::jsonb;
  v:=public.marketplace_admin_reports('pending','all',25,(n->>'at')::timestamptz,(n->>'id')::uuid);
 end loop;
 if cardinality(all_ids)<>expected then raise exception 'cursor omitted rows';end if;
 if exists(select 1 from jsonb_array_elements(public.marketplace_admin_reports('pending','review',25,null,null)->'rows') j where j->>'targetKind'<>'review') then raise exception 'filter mismatch';end if;
 begin perform public.marketplace_admin_reports('pending','all',51,null,null);raise exception 'invalid limit';exception when check_violation then null;end;
 begin perform public.marketplace_admin_reports('pending','all',25,now(),null);raise exception 'invalid cursor';exception when check_violation then null;end;
 a:=public.marketplace_admin_report_audit(25,null,null);if jsonb_array_length(a->'rows')<>1 then raise exception 'audit mismatch';end if;
 perform public.marketplace_decide_content_report(all_ids[1],'dismissed','fixture admin decision');
 a:=public.marketplace_admin_report_audit(1,null,null);if jsonb_array_length(a->'rows')<>1 or a->'next'='null'::jsonb then raise exception 'audit pagination missing';end if;
 n:=a->'next';v:=public.marketplace_admin_report_audit(1,(n->>'at')::timestamptz,(n->>'id')::uuid);if jsonb_array_length(v->'rows')<>1 or v->'next'<>'null'::jsonb or v->'rows'->0->>'id'=a->'rows'->0->>'id' then raise exception 'audit cursor';end if;
 raise notice 'PASS admin role separation, real totals, conflict filters, pagination and decision audit';
end$$;
reset role;
delete from marketplace_private.admin_members where user_id='10000000-0000-4000-8000-000000000011';
set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000011',false);
do $$begin begin perform public.marketplace_admin_overview();raise exception 'revoked admin allowed';exception when insufficient_privilege then null;end;end$$;
reset role;
select 'PASS admin fixture';
