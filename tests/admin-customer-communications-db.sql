-- ISOLATED DATABASE ONLY. Runner must independently verify disposable target.
begin;
do $test$
declare actor uuid:=gen_random_uuid();auditor uuid:=gen_random_uuid();customer uuid:=gen_random_uuid();msg uuid:=gen_random_uuid();app_msg uuid:=gen_random_uuid();suffix text:=left(replace(gen_random_uuid()::text,'-',''),20);p jsonb;r jsonb;lease uuid;f regprocedure:='public.marketplace_admin_customer_communications(text,jsonb)'::regprocedure;transport regprocedure:='public.marketplace_admin_customer_mail(text,uuid,uuid,jsonb)'::regprocedure;
begin
 if current_setting('uu.admin_communications_isolated_test',true) is distinct from 'yes' then raise exception 'BLOCKED: isolated target required';end if;
 if has_function_privilege('anon',f,'EXECUTE') or has_function_privilege('authenticated',f,'EXECUTE') or has_function_privilege('service_role',f,'EXECUTE') or not has_function_privilege('uu_admin_operator',f,'EXECUTE') or has_function_privilege('uu_admin_operator',transport,'EXECUTE') or not has_function_privilege('service_role',transport,'EXECUTE') then raise exception 'Communication ACL mismatch';end if;
 insert into marketplace_private.admin_operator_identities(username,auth_id) values('cma_'||suffix,actor),('cmb_'||suffix,auditor);
 insert into auth.users(id,email,email_confirmed_at,role,raw_user_meta_data) values(actor,'cma_'||suffix||'@admin.uu.invalid',now(),'uu_admin_operator','{}'),(auditor,'cmb_'||suffix||'@admin.uu.invalid',now(),'uu_admin_operator','{}'),(customer,'cm_'||suffix||'@uwo.ca',now(),'authenticated',jsonb_build_object('username','cm_'||left(suffix,17)));
 insert into marketplace_private.admin_members(user_id,role) values(actor,'administrator'),(auditor,'auditor');
 perform set_config('request.jwt.claim.role','uu_admin_operator',true);perform set_config('request.jwt.claim.sub',actor::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','uu_admin_operator')::text,true);
 r:=public.marketplace_admin_customer_communications('search',jsonb_build_object('search',customer::text));if r#>>'{data,0,id}' is distinct from customer::text then raise exception 'Search mismatch';end if;
 p:=jsonb_build_object('id',msg,'recipientId',customer,'channel','both','subject','Support fixture','message','Rollback-only customer communication');
 r:=public.marketplace_admin_customer_communications('send',p);if r#>>'{data,inAppState}' is distinct from 'recorded' or r#>>'{data,emailState}' is distinct from 'queued' then raise exception 'Initial record mismatch';end if;
 perform public.marketplace_admin_customer_communications('send',p);
 if (select count(*) from public.notifications n join marketplace_private.notification_events e on e.id=n.domain_event_id where e.source_key='admin-customer:'||msg::text)<>1 then raise exception 'Duplicate notification';end if;
 if exists(select 1 from marketplace_private.notification_deliveries d join public.notifications n on n.id=d.notification_id join marketplace_private.notification_events e on e.id=n.domain_event_id where e.source_key='admin-customer:'||msg::text) then raise exception 'Unexpected ordinary email queue';end if;
 begin perform public.marketplace_admin_customer_communications('send',p||'{"subject":"Changed"}'::jsonb);raise exception 'Changed replay accepted';exception when check_violation then null;end;
 r:=public.marketplace_admin_customer_communications('save_template',jsonb_build_object('id',null,'revision',null,'name','Fixture '||suffix,'subject','Fixture','message','Fixture'));if r#>>'{data,revision}' is distinct from '1' then raise exception 'Template create mismatch';end if;
 perform public.marketplace_admin_customer_communications('archive_template',jsonb_build_object('id',r#>>'{data,id}','revision',1));
 -- Simulate provider result inside isolated database only; no provider call.
 perform set_config('request.jwt.claim.role','service_role',true);perform set_config('request.jwt.claims','{"role":"service_role"}',true);
 r:=public.marketplace_admin_customer_mail('claim',actor,msg,jsonb_build_object('from','UU <support@resend.dev>','testOnly',true,'testRecipient','cm_'||suffix||'@uwo.ca'));if r->>'state' is distinct from 'claimed' then raise exception 'Transport claim mismatch';end if;lease:=(r->>'lease')::uuid;
 r:=public.marketplace_admin_customer_mail('claim',actor,msg,jsonb_build_object('from','UU <support@resend.dev>','testOnly',true,'testRecipient','cm_'||suffix||'@uwo.ca'));if r->>'state' is distinct from 'sending' then raise exception 'Concurrent lease mismatch';end if;
 r:=public.marketplace_admin_customer_mail('finish',actor,msg,jsonb_build_object('lease',lease,'providerId','fixture_'||suffix,'code',null));if r->>'state' is distinct from 'accepted' then raise exception 'Acceptance mismatch';end if;
 r:=public.marketplace_admin_customer_mail('lookup',actor,msg,'{}');perform public.marketplace_admin_customer_mail('observe',actor,msg,jsonb_build_object('providerId','fixture_'||suffix,'event','delivered','observedAfter',r->>'observedAfter'));
 perform set_config('request.jwt.claim.role','uu_admin_operator',true);perform set_config('request.jwt.claim.sub',actor::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','uu_admin_operator')::text,true);
 r:=public.marketplace_admin_customer_communications('get',jsonb_build_object('id',msg));if r#>>'{data,providerEvent}' is distinct from 'delivered' or (r->'data')?'envelope' then raise exception 'Delivery projection mismatch';end if;
 insert into public.notification_preferences(user_id,in_app_notifications,email_notifications) values(customer,false,false) on conflict(user_id) do update set in_app_notifications=false,email_notifications=false;
 r:=public.marketplace_admin_customer_communications('send',p||jsonb_build_object('id',app_msg));if r#>>'{data,inAppState}' is distinct from 'opt_out' or r#>>'{data,emailState}' is distinct from 'blocked' then raise exception 'Opt-out mismatch';end if;
 perform set_config('request.jwt.claim.sub',auditor::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',auditor,'role','uu_admin_operator')::text,true);
 perform public.marketplace_admin_customer_communications('get',jsonb_build_object('id',msg));
 begin perform public.marketplace_admin_customer_communications('send',p);raise exception 'Auditor write accepted';exception when insufficient_privilege then null;end;
 raise notice 'PASS isolated communication contract (simulated provider only)';
end;$test$;
rollback;
