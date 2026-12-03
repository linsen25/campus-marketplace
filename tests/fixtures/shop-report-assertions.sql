-- Validate real SQL roles, RLS, submission and immutable decision contract.
do $test$
declare
  buyer uuid:='10000000-0000-4000-8000-000000000001';
  owner_id uuid:='10000000-0000-4000-8000-000000000002';
  mod_id uuid:='10000000-0000-4000-8000-000000000010';
  unverified uuid:='10000000-0000-4000-8000-000000000004';
  shop uuid:='20000000-0000-4000-8000-000000000001';
  action uuid:='30000000-0000-4000-8000-000000000001';
  receipt jsonb; repeated jsonb; target uuid; i int;
  role_name text; tbl text; routine text;
begin
  foreach role_name in array array['anon','authenticated','service_role'] loop
    foreach tbl in array array['shop_reports','shop_report_moderators','shop_report_decisions'] loop
      if has_table_privilege(role_name,'marketplace_private.'||tbl,'SELECT,INSERT,UPDATE,DELETE') then raise exception 'Private table ACL failure'; end if;
      if not (select relrowsecurity from pg_class where oid=to_regclass('marketplace_private.'||tbl)) then raise exception 'Missing RLS'; end if;
    end loop;
  end loop;
  foreach routine in array array['public.marketplace_submit_shop_report(uuid,uuid,text,text)','public.marketplace_list_shop_reports(text)','public.marketplace_decide_shop_report(uuid,text,text)'] loop
    if has_function_privilege('anon',routine,'EXECUTE') or has_function_privilege('service_role',routine,'EXECUTE') or not has_function_privilege('authenticated',routine,'EXECUTE') then raise exception 'RPC ACL failure'; end if;
  end loop;
  raise notice 'PASS private RLS and explicit ACL';
  perform set_config('request.jwt.claim.sub',buyer::text,true);
  set local role anon;
  begin perform public.marketplace_submit_shop_report(shop,action,'fraud',''); raise exception 'anon submission allowed'; exception when insufficient_privilege then null; end;
  reset role;
  perform set_config('request.jwt.claim.sub',unverified::text,true);
  set local role authenticated;
  begin perform public.marketplace_submit_shop_report(shop,action,'fraud',''); raise exception 'unverified allowed'; exception when insufficient_privilege then null; end;
  reset role;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  set local role authenticated;
  begin perform public.marketplace_submit_shop_report(shop,action,'fraud',''); raise exception 'own shop allowed'; exception when check_violation then null; end;
  reset role;
  perform set_config('request.jwt.claim.sub',buyer::text,true);
  set local role authenticated;
  begin perform public.marketplace_submit_shop_report('20000000-0000-4000-8000-000000000008',action,'fraud',''); raise exception 'ineligible shop allowed'; exception when check_violation then null; end;
  begin perform public.marketplace_submit_shop_report(shop,action,'wrong',''); raise exception 'invalid reason allowed'; exception when check_violation then null; end;
  begin perform public.marketplace_submit_shop_report(shop,action,'fraud',repeat('a',1001)); raise exception 'long details allowed'; exception when check_violation then null; end;
  receipt:=public.marketplace_submit_shop_report(shop,action,'fraud','Fixture details');
  target:=(receipt->>'reportId')::uuid;
  if receipt->>'outcome'<>'received' or target is null then raise exception 'receipt missing'; end if;
  repeated:=public.marketplace_submit_shop_report(shop,action,'fraud','Fixture details');
  if receipt is distinct from repeated then raise exception 'retry mismatch'; end if;
  begin perform public.marketplace_submit_shop_report(shop,action,'other','changed'); raise exception 'conflicting retry allowed'; exception when unique_violation then null; end;
  repeated:=public.marketplace_submit_shop_report(shop,gen_random_uuid(),'other','');
  if repeated->>'outcome'<>'already_pending' or (repeated->>'reportId')::uuid<>target then raise exception 'duplicate report mismatch'; end if;
  begin perform public.marketplace_list_shop_reports('pending'); raise exception 'ordinary buyer could see reports'; exception when insufficient_privilege then null; end;
  begin perform public.marketplace_decide_shop_report(target,'upheld','test'); raise exception 'ordinary buyer could decide'; exception when insufficient_privilege then null; end;
  reset role;
  if (select count(*) from marketplace_private.shop_reports)<>1 then raise exception 'duplicate persisted'; end if;
  raise notice 'PASS verified other-shop submission, invalid inputs, retry and duplicate suppression';
  insert into marketplace_private.shop_report_moderators(user_id) values(buyer),(owner_id),(mod_id);
  set local role authenticated;
  if public.marketplace_list_shop_reports('pending')<>'[]'::jsonb then raise exception 'reporter conflict list allowed'; end if;
  begin perform public.marketplace_decide_shop_report(target,'upheld','test'); raise exception 'reporter conflict decision allowed'; exception when insufficient_privilege then null; end;
  reset role;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  set local role authenticated;
  if public.marketplace_list_shop_reports('pending')<>'[]'::jsonb then raise exception 'owner conflict list allowed'; end if;
  begin perform public.marketplace_decide_shop_report(target,'upheld','test'); raise exception 'owner conflict decision allowed'; exception when insufficient_privilege then null; end;
  reset role;
  perform set_config('request.jwt.claim.sub',mod_id::text,true);
  set local role authenticated;
  repeated:=public.marketplace_list_shop_reports('pending');
  if jsonb_array_length(repeated)<>1 or (repeated->0->>'id')::uuid<>target or (repeated->0 ? 'reporter_id') then raise exception 'queue projection wrong'; end if;
  begin perform public.marketplace_decide_shop_report(target,'upheld',''); raise exception 'missing note allowed'; exception when check_violation then null; end;
  receipt:=public.marketplace_decide_shop_report(target,'upheld','Fixture decision');
  if receipt->>'status'<>'upheld' then raise exception 'decision missing'; end if;
  if receipt is distinct from public.marketplace_decide_shop_report(target,'upheld','Fixture decision') then raise exception 'decision retry mismatch'; end if;
  begin perform public.marketplace_decide_shop_report(target,'dismissed','different'); raise exception 'decision overwrite allowed'; exception when unique_violation then null; end;
  if public.marketplace_list_shop_reports('pending')<>'[]'::jsonb or jsonb_array_length(public.marketplace_list_shop_reports('upheld'))<>1 then raise exception 'queue status not synchronized'; end if;
  reset role;
  if (select count(*) from marketplace_private.shop_report_decisions where report_id=target and moderator_id=mod_id and decision='upheld' and note='Fixture decision')<>1 then raise exception 'audit missing'; end if;
  if not (select eligible from public.shops where id=shop) then raise exception 'shop changed'; end if;
  delete from marketplace_private.shop_report_moderators where user_id=mod_id;
  set local role authenticated;
  begin perform public.marketplace_list_shop_reports('upheld'); raise exception 'revoked moderator allowed'; exception when insufficient_privilege then null; end;
  reset role;
  raise notice 'PASS moderation isolation, conflicts, decisions, audit, revoke and no shop mutation';
  perform set_config('request.jwt.claim.sub',buyer::text,true);
  set local role authenticated;
  for i in 2..5 loop
    perform public.marketplace_submit_shop_report(('20000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,gen_random_uuid(),'other','');
  end loop;
  begin
    perform public.marketplace_submit_shop_report('20000000-0000-4000-8000-000000000006',gen_random_uuid(),'other','');
    raise exception 'quota not enforced' using errcode='22000';
  exception when sqlstate 'P0001' then
    if sqlerrm<>'Report limit reached.' then raise; end if;
  end;
  reset role;
  if (select count(*) from marketplace_private.shop_reports where reporter_id=buyer)<>5 then raise exception 'quota persisted wrong'; end if;
  raise notice 'PASS rolling account quota';
end;
$test$;
select 'PASS shop report PostgreSQL fixture';
