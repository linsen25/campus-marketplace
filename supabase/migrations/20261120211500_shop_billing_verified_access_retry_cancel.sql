-- Verified membership projection, retry selection, and owner-scoped
-- cancellation preparation. No function grants Shop approval or entitlement.
begin;

create or replace function public.marketplace_shop_billing_claim_due_events(
  p_platform text,
  p_limit integer default 10
) returns table(provider_event_id text)
language plpgsql security definer set search_path='' as $$
begin
  if p_platform !~ '^acct_[A-Za-z0-9]+$' or p_limit not between 1 and 25 then
    raise exception 'Invalid Billing retry request.' using errcode='23514';
  end if;
  return query
    select e.provider_event_id
    from marketplace_private.shop_billing_events e
    where e.provider='stripe' and e.provider_account_id=p_platform
      and ((e.processing_status='retryable' and e.next_retry_at<=clock_timestamp())
        or (e.processing_status='processing' and e.lease_until<=clock_timestamp()))
    order by coalesce(e.next_retry_at,e.lease_until), e.received_at
    limit p_limit
    for update skip locked;
end;$$;

create or replace function public.marketplace_shop_billing_prepare_cancel(
  p_owner uuid,
  p_platform text
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_subscription marketplace_private.shop_billing_subscriptions;
  v_customer marketplace_private.shop_billing_customers;
begin
  if p_owner is null or p_platform !~ '^acct_[A-Za-z0-9]+$' then
    raise exception 'Invalid Billing cancellation request.' using errcode='23514';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('shop_billing_cancel:'||p_owner::text||':'||p_platform,0));
  perform 1 from public.shops s where s.owner_id=p_owner for key share;
  if not found then raise exception 'Owned Shop required.' using errcode='42501'; end if;
  select * into v_subscription from marketplace_private.shop_billing_subscriptions s
    where s.owner_id=p_owner and s.provider='stripe' and s.provider_account_id=p_platform
      and s.status in ('active','trialing','past_due')
    order by s.updated_at desc limit 1 for update;
  if not found then return jsonb_build_object('state','none'); end if;
  select * into v_customer from marketplace_private.shop_billing_customers c
    where c.id=v_subscription.billing_customer_id for key share;
  if not found then raise exception 'Billing customer binding was not found.' using errcode='23514'; end if;
  return jsonb_build_object('state',case when v_subscription.cancel_at_period_end then 'already_requested' else 'ready' end,
    'subscriptionId',v_subscription.provider_subscription_id,'customerId',v_customer.provider_customer_id,
    'revision',v_subscription.revision);
end;$$;

create or replace function public.marketplace_shop_billing_record_cancel_request(
  p_owner uuid,
  p_platform text,
  p_value jsonb
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_subscription marketplace_private.shop_billing_subscriptions;
  v_customer marketplace_private.shop_billing_customers;
  v_updated timestamptz;
begin
  if p_owner is null or p_platform !~ '^acct_[A-Za-z0-9]+$'
     or jsonb_typeof(p_value) is distinct from 'object'
     or exists(select 1 from jsonb_object_keys(p_value) k where k not in ('subscriptionId','customerId','cancelAtPeriodEnd','providerUpdatedAt'))
     or (p_value->>'subscriptionId') !~ '^sub_[A-Za-z0-9]+$'
     or (p_value->>'customerId') !~ '^cus_[A-Za-z0-9]+$'
     or (p_value->>'cancelAtPeriodEnd') is distinct from 'true'
     or nullif(p_value->>'providerUpdatedAt','') is null then
    raise exception 'Invalid Billing cancellation state.' using errcode='23514';
  end if;
  v_updated := (p_value->>'providerUpdatedAt')::timestamptz;
  perform pg_advisory_xact_lock(hashtextextended('shop_billing_cancel:'||p_owner::text||':'||p_platform,0));
  select * into v_subscription from marketplace_private.shop_billing_subscriptions s
    where s.owner_id=p_owner and s.provider='stripe' and s.provider_account_id=p_platform
      and s.provider_subscription_id=p_value->>'subscriptionId' for update;
  if not found then raise exception 'Billing subscription binding was not found.' using errcode='23514'; end if;
  select * into v_customer from marketplace_private.shop_billing_customers c where c.id=v_subscription.billing_customer_id for key share;
  if not found or v_customer.provider_customer_id<>p_value->>'customerId' then
    raise exception 'Billing customer binding mismatch.' using errcode='23514';
  end if;
  if v_subscription.provider_updated_at is null or v_updated>=v_subscription.provider_updated_at then
    update marketplace_private.shop_billing_subscriptions set cancel_at_period_end=true,
      provider_updated_at=v_updated,revision=revision+1,updated_at=clock_timestamp()
      where id=v_subscription.id returning * into v_subscription;
  end if;
  return jsonb_build_object('state','cancel_at_period_end','revision',v_subscription.revision,
    'periodEnd',v_subscription.current_period_end);
end;$$;

revoke all on function public.marketplace_shop_billing_claim_due_events(text,integer),public.marketplace_shop_billing_prepare_cancel(uuid,text),public.marketplace_shop_billing_record_cancel_request(uuid,text,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.marketplace_shop_billing_claim_due_events(text,integer),public.marketplace_shop_billing_prepare_cancel(uuid,text),public.marketplace_shop_billing_record_cancel_request(uuid,text,jsonb) to service_role;

commit;
