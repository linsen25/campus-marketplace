-- ISOLATED DATABASE ONLY. Requires migration applied to an audited disposable DB.
-- Never execute on hosted UU. A runner must independently verify the isolated target,
-- then set uu.admin_financial_isolated_test = 'yes' in the same session.
begin;
do $fixture$
declare
  f regprocedure:='public.marketplace_admin_financial(text,text,text,timestamptz,text)'::regprocedure;
  actor uuid:=gen_random_uuid(); auditor uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid();
  suffix text:=replace(gen_random_uuid()::text,'-','');
  plat text:='acct_FinancialFixture'||replace(gen_random_uuid()::text,'-','');
  v jsonb; w jsonb; view_name text;
begin
  if current_setting('uu.admin_financial_isolated_test',true) is distinct from 'yes' then
    raise exception 'BLOCKED: isolated database authorization required';
  end if;
  if has_function_privilege('anon',f,'EXECUTE') or has_function_privilege('authenticated',f,'EXECUTE')
    or has_function_privilege('service_role',f,'EXECUTE') or not has_function_privilege('uu_admin_operator',f,'EXECUTE') then
    raise exception 'Financial RPC ACL mismatch'; end if;
  insert into marketplace_private.admin_operator_identities(username,auth_id) values
    ('fina_'||left(suffix,20),actor),('finb_'||left(suffix,20),auditor),('finc_'||left(suffix,20),outsider);
  insert into auth.users(id,email,email_confirmed_at,role,raw_user_meta_data) values
    (actor,'fina_'||left(suffix,20)||'@admin.uu.invalid',now(),'uu_admin_operator','{}'),
    (auditor,'finb_'||left(suffix,20)||'@admin.uu.invalid',now(),'uu_admin_operator','{}'),
    (outsider,'finc_'||left(suffix,20)||'@admin.uu.invalid',now(),'uu_admin_operator','{}');
  insert into marketplace_private.admin_members(user_id,role) values(actor,'administrator'),(auditor,'auditor');
  -- Same-time events force the tie-breaking cursor path. A separate platform is excluded.
  insert into marketplace_private.stripe_webhook_inbox(platform,mode,event_id,event_type,account_scope,purpose,provider_ref,received_at)
  select plat,'test','evt_'||suffix||i,'payment_intent.succeeded',plat,'marketplace_order','pi_'||suffix||i,now()
  from generate_series(1,26) g(i);
  insert into marketplace_private.stripe_webhook_inbox(platform,mode,event_id,event_type,account_scope,purpose,provider_ref,received_at)
  values(plat||'Other','test','evt_'||suffix||'99','payment_intent.succeeded',plat||'Other','marketplace_order','pi_'||suffix||'99',now());
  perform set_config('request.jwt.claim.role','uu_admin_operator',true);
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','uu_admin_operator')::text,true);
  v:=public.marketplace_admin_financial(plat,'overview');
  if v#>>'{access,role}' is distinct from 'administrator' or (v#>>'{summary,webhooks}')::int<>26
     or jsonb_array_length(v->'trend')<>30 or v->>'mode'<>'test' then raise exception 'Financial overview mismatch';end if;
  foreach view_name in array array['transactions','refunds','transfers','subscriptions','invoices','one_month','workers','cases'] loop
    v:=public.marketplace_admin_financial(plat,view_name);
    if v->>'view' is distinct from view_name or jsonb_typeof(v->'rows')<>'array' then raise exception 'Financial branch mismatch: %',view_name;end if;
  end loop;
  v:=public.marketplace_admin_financial(plat,'webhooks');
  if jsonb_array_length(v->'rows')<>25 or v->'next'='null'::jsonb then raise exception 'Financial first page mismatch';end if;
  w:=public.marketplace_admin_financial(plat,'webhooks',null,(v#>>'{next,at}')::timestamptz,v#>>'{next,id}');
  if jsonb_array_length(w->'rows')<>1 or w->'next'<>'null'::jsonb or exists(select 1 from jsonb_array_elements(v->'rows') x where x->>'id'=w#>>'{rows,0,id}') then raise exception 'Financial continuation mismatch';end if;
  v:=public.marketplace_admin_financial(plat,'webhooks','evt_'||suffix||'1');
  if jsonb_array_length(v->'rows')<>1 then raise exception 'Exact search mismatch';end if;
  v:=public.marketplace_admin_financial(plat,'webhooks','evt_'||suffix||'99');
  if jsonb_array_length(v->'rows')<>0 then raise exception 'Platform boundary mismatch';end if;
  perform set_config('request.jwt.claim.sub',auditor::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',auditor,'role','uu_admin_operator')::text,true);
  v:=public.marketplace_admin_financial(plat,'overview');
  if v#>>'{access,role}' is distinct from 'auditor' then raise exception 'Auditor read mismatch';end if;
  perform set_config('request.jwt.claim.sub',outsider::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',outsider,'role','uu_admin_operator')::text,true);
  begin
    perform public.marketplace_admin_financial(plat,'overview');
    raise exception 'Unapproved operator was accepted';
  exception when insufficient_privilege then null;end;
  raise notice 'PASS isolated financial read contract: grants, membership, all branches, platform, search and cursor';
end;$fixture$;
rollback;
