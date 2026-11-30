-- Participant-scoped, read-only facts for terminal Order History.
-- This migration does not alter Order state, payment execution, cancellation,
-- refund handling, inventory, or any source event.
begin;

do $guard$
begin
  if to_regclass('public.orders') is null
    or to_regclass('public.transaction_events') is null
    or to_regclass('marketplace_private.order_agreements') is null
    or to_regclass('marketplace_private.order_protection') is null
    or to_regclass('marketplace_private.interac_payment_confirmations') is null
    or to_regprocedure('marketplace_private.is_verified_user()') is null then
    raise exception 'Order History trusted-event prerequisites are missing.';
  end if;
end;
$guard$;

create or replace function public.marketplace_order_history_events(p_order_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  current_order public.orders;
begin
  if auth.uid() is null
     or not coalesce(marketplace_private.is_verified_user(), false) then
    raise exception 'Verified Order participant required.' using errcode = '42501';
  end if;

  select * into current_order
  from public.orders
  where id = p_order_id;

  if current_order.id is null
     or (current_order.buyer_id is distinct from auth.uid()
         and current_order.seller_id is distinct from auth.uid()) then
    raise exception 'Order participant required.' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'orderId', current_order.id,
    'events', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', facts.id,
          'eventType', facts.event_type,
          'occurredAt', facts.occurred_at,
          'actorRole', facts.actor_role
        )
        order by facts.occurred_at, facts.id
      )
      from (
        select
          event.id::text as id,
          event.event_type,
          event.created_at as occurred_at,
          event.actor_role
        from public.transaction_events event
        where event.order_id = current_order.id
          and event.event_type = any(array[
            'payment_paid',
            'external_exchange_buyer_confirmed',
            'external_exchange_seller_confirmed',
            'external_exchange_completed',
            'handoff_confirmed',
            'courier_shipped',
            'courier_delivered',
            'order_completed'
          ])

        union all

        select
          current_order.id::text || ':agreement-buyer-confirmed',
          'agreement_buyer_confirmed',
          agreement.buyer_confirmed_at,
          'buyer'
        from marketplace_private.order_agreements agreement
        where agreement.order_id = current_order.id
          and agreement.buyer_confirmed_at is not null

        union all

        select
          current_order.id::text || ':agreement-seller-confirmed',
          'agreement_seller_confirmed',
          agreement.seller_confirmed_at,
          'seller'
        from marketplace_private.order_agreements agreement
        where agreement.order_id = current_order.id
          and agreement.seller_confirmed_at is not null

        union all

        select
          current_order.id::text || ':interac-buyer-reported',
          'interac_buyer_reported',
          confirmation.buyer_reported_at,
          'buyer'
        from marketplace_private.interac_payment_confirmations confirmation
        where confirmation.order_id = current_order.id
          and confirmation.buyer_reported_at is not null
          and coalesce(
            current_order.terms_snapshot->'terms'->>'payment_method',
            current_order.terms_snapshot->'terms'->>'payment_mode'
          ) = 'interac_etransfer'

        union all

        select
          current_order.id::text || ':interac-seller-confirmed',
          'interac_seller_confirmed',
          confirmation.seller_received_at,
          'seller'
        from marketplace_private.interac_payment_confirmations confirmation
        where confirmation.order_id = current_order.id
          and confirmation.seller_received_at is not null
          and coalesce(
            current_order.terms_snapshot->'terms'->>'payment_method',
            current_order.terms_snapshot->'terms'->>'payment_mode'
          ) = 'interac_etransfer'

        union all

        select
          current_order.id::text || ':protection-completed',
          'protection_completed',
          protection.completed_at,
          'system'
        from marketplace_private.order_protection protection
        where protection.order_id = current_order.id
          and protection.completed_at is not null
      ) as facts
    ), '[]'::jsonb)
  );
end;
$function$;

revoke all on function public.marketplace_order_history_events(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.marketplace_order_history_events(uuid)
  to authenticated;

commit;
