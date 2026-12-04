-- Read-only Admin Financial Management. Does not execute a worker or call Stripe.
begin;
create function public.marketplace_admin_financial(
  p_platform text, p_view text, p_search text default null,
  p_cursor_at timestamptz default null, p_cursor_id text default null
) returns jsonb
language plpgsql stable security definer set search_path='' as $fn$
declare
  a jsonb; totals jsonb:=null; trend jsonb:=null; health jsonb:=null;
  queues jsonb; sched jsonb; page_rows jsonb:='[]'::jsonb; next_cursor jsonb:=null;
  t timestamptz:=now(); today date:=(t at time zone 'America/Toronto')::date;
  start_at timestamptz:=((today-29)::timestamp at time zone 'America/Toronto');
begin
  -- Separate operator identity + current live membership. No ordinary user/service bypass.
  if auth.role() is distinct from 'uu_admin_operator' or not exists (
    select 1 from marketplace_private.admin_operator_identities i join auth.users u on u.id=i.auth_id
    where u.id=auth.uid() and u.role='uu_admin_operator' and u.email_confirmed_at is not null
      and lower(u.email)=i.username||'@admin.uu.invalid'
  ) then raise exception 'Financial administrator permission required.' using errcode='42501'; end if;
  a:=marketplace_private.admin_console_access();
  if a->>'role' not in ('administrator','auditor') or not coalesce((a->>'audit')::boolean,false) then
    raise exception 'Financial administrator permission required.' using errcode='42501';
  end if;
  if p_platform is null or p_platform !~ '^acct_[A-Za-z0-9]{1,240}$'
     or p_view is null or p_view not in ('overview','transactions','refunds','transfers','subscriptions','invoices','one_month','webhooks','workers','cases')
     or (p_search is not null and p_search !~ '^[A-Za-z0-9_.:-]{1,160}$')
     or (p_cursor_at is null)<>(p_cursor_id is null)
     or (p_cursor_id is not null and p_cursor_id !~ '^([a-f0-9]{64}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$')
     or (p_view='overview' and (p_search is not null or p_cursor_at is not null)) then
    raise exception 'Invalid financial read request.' using errcode='22023';
  end if;
  if p_view='overview' then
    select jsonb_build_object(
      'paymentAttempts',count(*), 'paid',count(*) filter(where x.status='paid'),
      'processing',count(*) filter(where x.status='processing'), 'failed',count(*) filter(where x.status='failed'),
      'paidCadCents',coalesce(sum(x.provider_amount_cents) filter(where x.status='paid' and lower(x.provider_currency)='cad'),0),
      'recordedFeeCadCents',coalesce(sum(e.buyer_service_fee_cents) filter(where x.status='paid' and lower(x.provider_currency)='cad'),0),
      'paidWithoutCadAmount',count(*) filter(where x.status='paid' and (x.provider_amount_cents is null or lower(x.provider_currency) is distinct from 'cad')),
      'paidCadWithoutFee',count(*) filter(where x.status='paid' and lower(x.provider_currency)='cad' and e.buyer_service_fee_cents is null),
      'refunds',(select count(*) from marketplace_private.order_refund_operations r where r.provider_platform=p_platform and r.provider_mode='test'),
      'transfers',(select count(*) from marketplace_private.order_transfer_operations r where r.provider_platform=p_platform and r.provider_mode='test'),
      'manualReview',(select count(*) from marketplace_private.operational_cases c where c.requires_manual_review and c.review_status<>'resolved' and ((c.provider_platform=p_platform and c.provider_mode='test') or c.provider is null)),
      'webhooks',(select count(*) from marketplace_private.stripe_webhook_inbox w where w.platform=p_platform and w.mode='test')
    ) into totals from marketplace_private.campus_payment_attempts x
    left join marketplace_private.v2_order_economics e on e.order_id=x.order_id
    where x.provider='stripe' and x.provider_mode='test' and x.provider_platform=p_platform and x.provider_purpose='marketplace_order';
    with daily as (
      select (x.finished_at at time zone 'America/Toronto')::date d,count(*) n,
        coalesce(sum(x.provider_amount_cents) filter(where lower(x.provider_currency)='cad'),0) cents
      from marketplace_private.campus_payment_attempts x
      where x.provider='stripe' and x.provider_mode='test' and x.provider_platform=p_platform and x.provider_purpose='marketplace_order'
        and x.status='paid' and x.finished_at>=start_at and x.finished_at<=t group by 1
    ) select jsonb_agg(jsonb_build_object('date',(today-29+g.i)::text,'paid',coalesce(d.n,0),'cadCents',coalesce(d.cents,0)) order by g.i)
    into trend from generate_series(0,29) g(i) left join daily d on d.d=today-29+g.i;
    -- Reuse existing bounded queue metrics, without calling the privileged start/finish RPC.
    queues:=marketplace_private.worker_queue_snapshot(p_platform);
    sched:=marketplace_private.worker_scheduler_snapshot();
    health:=jsonb_build_object('queues',jsonb_build_object(
      'stripeWebhook',queues->'stripeWebhook','paymentReconciliation',queues->'paymentReconciliation',
      'refundOperations',queues->'refundOperations','transferOperations',queues->'transferOperations','operationalCases',queues->'operationalCases'),
      'schedulerAvailable',coalesce((sched->>'available')::boolean,false),'missingJobs',coalesce(sched->'missing','[]'::jsonb),
      'lastWorker',(select jsonb_build_object('status',w.status,'enabled',w.enabled,'startedAt',w.started_at,'completedAt',w.completed_at)
        from marketplace_private.worker_runtime_runs w where w.worker_kind='stripe_worker' and w.provider_platform=p_platform
        order by w.started_at desc,w.id desc limit 1));
  else
    -- All projections are explicitly allowlisted. No raw event, card, account token, lease or PII.
    with entries as (
      select x.id::text as id,
        x.started_at as at,
        x.provider_reference as reference,
        x.order_id::text as order_id,
        x.status as status,
        x.provider_status as provider_status,
        x.provider_amount_cents as amount_cents,
        x.provider_currency as currency,
        e.buyer_service_fee_cents as fee_cents,
        x.provider_reconcile_state as detail,
        x.provider_exception_code as error_code,
        x.provider_reconcile_attempts as attempts,
        x.finished_at as related_at,
        'test'::text as record_scope
      from marketplace_private.campus_payment_attempts x left join marketplace_private.v2_order_economics e on e.order_id=x.order_id
      where p_view='transactions' and x.provider='stripe' and x.provider_mode='test' and x.provider_platform=p_platform and x.provider_purpose='marketplace_order'
      union all
      select x.id::text as id,
        x.created_at as at,
        x.refund_ref as reference,
        x.order_id::text as order_id,
        x.state as status,
        x.provider_status as provider_status,
        x.amount_cents as amount_cents,
        x.currency as currency,
        null::bigint as fee_cents,
        null::text as detail,
        x.last_error_code as error_code,
        x.attempts as attempts,
        x.updated_at as related_at,
        'test'::text as record_scope
      from marketplace_private.order_refund_operations x
      where p_view='refunds' and x.provider='stripe' and x.provider_mode='test' and x.provider_platform=p_platform
      union all
      select x.id::text as id,
        x.created_at as at,
        x.transfer_ref as reference,
        x.order_id::text as order_id,
        x.state as status,
        x.provider_status as provider_status,
        x.amount_cents as amount_cents,
        x.currency as currency,
        null::bigint as fee_cents,
        x.transfer_kind as detail,
        x.last_error_code as error_code,
        x.attempts as attempts,
        x.updated_at as related_at,
        'test'::text as record_scope
      from marketplace_private.order_transfer_operations x
      where p_view='transfers' and x.provider='stripe' and x.provider_mode='test' and x.provider_platform=p_platform
      union all
      select x.id::text as id,
        x.created_at as at,
        x.provider_subscription_id as reference,
        null::text as order_id,
        x.status as status,
        null::text as provider_status,
        null::bigint as amount_cents,
        null::text as currency,
        null::bigint as fee_cents,
        x.tier||case when x.cancel_at_period_end then ':cancel_at_period_end' else '' end as detail,
        null::text as error_code,
        null::integer as attempts,
        x.current_period_end as related_at,
        'mode_unrecorded'::text as record_scope
      from marketplace_private.shop_billing_subscriptions x
      where p_view='subscriptions' and x.provider='stripe' and x.provider_account_id=p_platform
      union all
      select x.id::text as id,
        x.created_at as at,
        x.provider_invoice_id as reference,
        null::text as order_id,
        x.status as status,
        null::text as provider_status,
        x.amount_paid_cents as amount_cents,
        x.currency as currency,
        null::bigint as fee_cents,
        x.reconciliation_state as detail,
        null::text as error_code,
        x.attempt_count as attempts,
        x.paid_at as related_at,
        'mode_unrecorded'::text as record_scope
      from marketplace_private.shop_billing_invoices x
      where p_view='invoices' and x.provider='stripe' and x.provider_account_id=p_platform
      union all
      select x.id::text as id,
        x.paid_at as at,
        x.provider_payment_intent_id as reference,
        null::text as order_id,
        'verified_payment_proof'::text as status,
        null::text as provider_status,
        x.amount_paid_cents as amount_cents,
        x.currency as currency,
        null::bigint as fee_cents,
        x.tier as detail,
        null::text as error_code,
        null::integer as attempts,
        x.service_period_end as related_at,
        'mode_unrecorded'::text as record_scope
      from marketplace_private.shop_billing_payment_proofs x
      where p_view='one_month' and x.provider='stripe' and x.provider_account_id=p_platform
      union all
      select encode(sha256(convert_to(jsonb_build_array(x.account_scope,x.event_id)::text,'UTF8')),'hex') as id,
        x.received_at as at,
        x.event_id as reference,
        null::text as order_id,
        x.status as status,
        x.event_type as provider_status,
        null::bigint as amount_cents,
        null::text as currency,
        null::bigint as fee_cents,
        x.purpose as detail,
        x.error_code as error_code,
        x.attempts as attempts,
        x.processed_at as related_at,
        'test'::text as record_scope
      from marketplace_private.stripe_webhook_inbox x
      where p_view='webhooks' and x.platform=p_platform and x.mode='test'
      union all
      select x.id::text as id,
        x.started_at as at,
        null::text as reference,
        null::text as order_id,
        x.status as status,
        null::text as provider_status,
        null::bigint as amount_cents,
        null::text as currency,
        null::bigint as fee_cents,
        case when x.enabled then 'enabled' else 'disabled' end as detail,
        null::text as error_code,
        x.retry_count as attempts,
        x.completed_at as related_at,
        'mode_unrecorded'::text as record_scope
      from marketplace_private.worker_runtime_runs x
      where p_view='workers' and x.worker_kind='stripe_worker' and x.provider_platform=p_platform
      union all
      select x.id::text as id,
        x.created_at as at,
        x.provider_object_ref as reference,
        x.order_id::text as order_id,
        x.review_status as status,
        x.risk_level as provider_status,
        null::bigint as amount_cents,
        null::text as currency,
        null::bigint as fee_cents,
        x.category as detail,
        null::text as error_code,
        null::integer as attempts,
        x.response_due_at as related_at,
        case when x.provider is null then 'internal' else 'test' end as record_scope
      from marketplace_private.operational_cases x
      where p_view='cases' and ((x.provider_platform=p_platform and x.provider_mode='test') or x.provider is null)
    ), visible as (
      select id,at,
        case when reference ~ '^(pi|re|tr|evt|sub|in|ch|dp|po)_[A-Za-z0-9]{1,240}$' then reference end reference,
        order_id,status,
        case when provider_status ~ '^[a-zA-Z0-9_.:-]{1,160}$' then provider_status end provider_status,
        amount_cents,case when currency ~ '^[a-zA-Z]{3}$' then upper(currency) end currency,fee_cents,
        case when detail ~ '^[a-zA-Z0-9_.:-]{1,160}$' then detail end detail,
        case when error_code ~ '^[a-zA-Z0-9_.:-]{1,80}$' then error_code end error_code,
        attempts,related_at,record_scope
      from entries
    ), candidates as (
      select * from visible
      where (p_cursor_at is null or (at,id)<(p_cursor_at,p_cursor_id))
        and (p_search is null or p_search in (id,reference,order_id))
      order by at desc,id desc limit 26
    ), ranked as (
      select *,row_number() over(order by at desc,id desc) rn from candidates
    ) select coalesce(jsonb_agg(jsonb_build_object(
        'id',id,'at',at,'reference',reference,'orderId',order_id,'status',status,'providerStatus',provider_status,
        'amountCents',amount_cents,'currency',currency,'feeCents',fee_cents,'detail',detail,'errorCode',error_code,
        'attempts',attempts,'relatedAt',related_at,'recordScope',record_scope
      ) order by rn) filter(where rn<=25),'[]'::jsonb),
      case when count(*)>25 then jsonb_build_object('at',max(at) filter(where rn=25),'id',max(id) filter(where rn=25)) else null end
      into page_rows,next_cursor from ranked;
  end if;
  return jsonb_build_object('access',a,'asOf',t,'mode','test','view',p_view,'summary',totals,'trend',trend,'health',health,'rows',page_rows,'next',next_cursor);
end;$fn$;
revoke all on function public.marketplace_admin_financial(text,text,text,timestamptz,text) from public,anon,authenticated,service_role,uu_admin_operator;
grant execute on function public.marketplace_admin_financial(text,text,text,timestamptz,text) to uu_admin_operator;
do $acl$
begin
  if has_function_privilege('anon','public.marketplace_admin_financial(text,text,text,timestamptz,text)','EXECUTE')
    or has_function_privilege('authenticated','public.marketplace_admin_financial(text,text,text,timestamptz,text)','EXECUTE')
    or has_function_privilege('service_role','public.marketplace_admin_financial(text,text,text,timestamptz,text)','EXECUTE')
    or not has_function_privilege('uu_admin_operator','public.marketplace_admin_financial(text,text,text,timestamptz,text)','EXECUTE') then
    raise exception 'Invalid financial admin RPC grants'; end if;
end;$acl$;
notify pgrst,'reload schema';
commit;
