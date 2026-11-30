-- Contract for the participant-only, terminal-safe History event projection.
-- Reuses B07/B09 fixtures from the isolated native PostgreSQL harness.

select public.b07_actor('22222222-2222-4222-8222-222222222222');

do $history$
declare
  external_order uuid;
  events jsonb;
  buyer_events jsonb;
  buyer_agreed_at timestamptz;
  seller_agreed_at timestamptz;
  completed_at timestamptz;
begin
  external_order := public.b09_make('history-external');
  perform public.b07_actor('22222222-2222-4222-8222-222222222222');
  perform public.marketplace_confirm_external_exchange(
    external_order,
    gen_random_uuid()
  );
  perform public.b07_actor('11111111-1111-4111-8111-111111111111');
  perform public.marketplace_confirm_external_exchange(
    external_order,
    gen_random_uuid()
  );
  perform public.b07_actor('22222222-2222-4222-8222-222222222222');
  events := public.marketplace_order_history_events(external_order)->'events';
  select buyer_confirmed_at, seller_confirmed_at
    into buyer_agreed_at, seller_agreed_at
    from marketplace_private.order_agreements
    where order_id=external_order;
  select created_at into completed_at
    from public.transaction_events
    where order_id=external_order and event_type='order_completed';
  perform public.b07_assert(
    events @> '[{"eventType":"external_exchange_buyer_confirmed"}]'::jsonb
      and events @> '[{"eventType":"external_exchange_seller_confirmed"}]'::jsonb
      and events @> '[{"eventType":"external_exchange_completed"}]'::jsonb,
    'external completion projects only recorded exchange events'
  );
  perform public.b07_assert(
    (select (event->>'occurredAt')::timestamptz
       from jsonb_array_elements(events) event
      where event->>'eventType'='agreement_buyer_confirmed')=buyer_agreed_at
    and (select (event->>'occurredAt')::timestamptz
       from jsonb_array_elements(events) event
      where event->>'eventType'='agreement_seller_confirmed')=seller_agreed_at
    and (select (event->>'occurredAt')::timestamptz
       from jsonb_array_elements(events) event
      where event->>'eventType'='order_completed')=completed_at,
    'agreement and completed timestamps are returned from their authoritative records'
  );
  perform public.b07_actor('11111111-1111-4111-8111-111111111111');
  buyer_events := public.marketplace_order_history_events(external_order)->'events';
  perform public.b07_assert(
    buyer_events=events,
    'Buyer and Seller receive the same participant-scoped trusted facts'
  );
  perform public.b07_actor('22222222-2222-4222-8222-222222222222');
  perform public.b07_assert(
    not exists(
      select 1
      from jsonb_array_elements(events) event
      where event ? 'buyerReference' or event ? 'trackingReference'
    ),
    'History event projection redacts private payment and tracking references'
  );

  -- RPC output is ordered by timestamp then immutable event ID. It is not a
  -- semantic-deduplication layer: unique transition keys prevent normal
  -- duplicate writes, while the UI projection handles repeated IDs fail-closed.
  insert into public.transaction_events(
    conversation_id,request_id,order_id,actor_role,event_type,created_at,
    transition_key,metadata
  )
  select conversation_id,request_id,id,'seller','handoff_confirmed',completed_at,
    id::text||':history-duplicate-a',jsonb_build_object('orderId',id)
  from public.orders where id=external_order;
  insert into public.transaction_events(
    conversation_id,request_id,order_id,actor_role,event_type,created_at,
    transition_key,metadata
  )
  select conversation_id,request_id,id,'seller','handoff_confirmed',completed_at,
    id::text||':history-duplicate-b',jsonb_build_object('orderId',id)
  from public.orders where id=external_order;
  events := public.marketplace_order_history_events(external_order)->'events';
  perform public.b07_assert(
    (select count(*) from jsonb_array_elements(events) event
      where event->>'eventType'='handoff_confirmed')=2,
    'raw RPC preserves distinct persisted event IDs rather than claiming semantic deduplication'
  );
  perform public.b07_assert(
    (select string_agg(event->>'id',',' order by ordinality)
       from jsonb_array_elements(events) with ordinality event
      where event->>'eventType'='handoff_confirmed')
    = external_order::text||':history-duplicate-a,'||external_order::text||':history-duplicate-b',
    'same-time raw events are deterministically ordered by ID'
  );

end;
$history$;

do $history$
declare
  handoff_order uuid;
  credential jsonb;
  events jsonb;
  handoff_at timestamptz;
begin
  perform public.b07_actor('22222222-2222-4222-8222-222222222222');
  handoff_order := public.b09_paid('history-handoff');
  credential := public.marketplace_handoff_credential(handoff_order);
  perform public.b07_actor('11111111-1111-4111-8111-111111111111');
  perform public.marketplace_verify_handoff(
    handoff_order,'code',credential->>'code',gen_random_uuid()
  );
  select created_at into handoff_at
    from public.transaction_events
    where order_id=handoff_order and event_type='handoff_confirmed';
  events := public.marketplace_order_history_events(handoff_order)->'events';
  perform public.b07_assert(
    (select (event->>'occurredAt')::timestamptz
       from jsonb_array_elements(events) event
      where event->>'eventType'='handoff_confirmed')=handoff_at,
    'handoff timestamp is returned from the recorded handoff event'
  );
end;
$history$;

do $history$
declare
  interac_order uuid;
  events jsonb;
begin
  interac_order := public.b09_make('history-interac', 'interac_etransfer');
  perform public.marketplace_report_interac_payment(interac_order, 'History fixture');
  perform public.b07_actor('11111111-1111-4111-8111-111111111111');
  perform public.marketplace_confirm_interac_receipt(interac_order);
  perform public.b07_actor('22222222-2222-4222-8222-222222222222');
  events := public.marketplace_order_history_events(interac_order)->'events';
  perform public.b07_assert(
    events @> '[{"eventType":"interac_buyer_reported"}]'::jsonb
      and events @> '[{"eventType":"interac_seller_confirmed"}]'::jsonb,
    'Interac History distinguishes buyer report from seller receipt confirmation'
  );
end;
$history$;

set role authenticated;
select public.b07_actor('44444444-4444-4444-8444-444444444444');
select public.b07_reject(
  format(
    'select public.marketplace_order_history_events(%L)',
    (select order_id from public.b09_scope where label = 'history-external')
  ),
  '42501'
);
set role anon;
select public.b07_actor(null);
select public.b07_reject(
  format(
    'select public.marketplace_order_history_events(%L)',
    (select order_id from public.b09_scope where label = 'history-external')
  ),
  '42501'
);
reset role;
set role authenticated;
select public.b07_reject(
  'select * from marketplace_private.interac_payment_confirmations',
  '42501'
);
reset role;
