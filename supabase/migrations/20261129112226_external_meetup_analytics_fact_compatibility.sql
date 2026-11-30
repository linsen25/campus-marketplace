-- Shop Analysis originally accepted only the legacy mutual-attestation fact
-- for external Orders.  External on-campus Orders can now complete through a
-- seller-redeemed QR/code authorization.  Preserve the older path and add
-- only that exact durable completion fact to the analytics read projection.
begin;

do $guard$
begin
  if to_regprocedure('marketplace_private.completed_order_facts(uuid,timestamptz,timestamptz)') is null
     or to_regprocedure('marketplace_private.payment_mode(jsonb)') is null
     or to_regclass('marketplace_private.handoff_authorizations') is null
     or to_regclass('marketplace_private.external_exchanges') is null
     or to_regclass('public.transaction_events') is null then
    raise exception 'External analytics fact prerequisites are missing.'
      using errcode = '55000';
  end if;
end;
$guard$;

create or replace function marketplace_private.external_completed_sale_eligible(
  o public.orders
) returns boolean
language sql stable security definer set search_path = '' as $$
  select o.payment_status <> 'refunded'
    and marketplace_private.payment_mode(o.terms_snapshot->'terms') = 'external'
    and not exists (
      select 1 from marketplace_private.external_exchanges exchange
      where exchange.order_id = o.id and exchange.disputed_at is not null
    )
    and (
      exists (
        select 1 from marketplace_private.external_exchanges exchange
        where exchange.order_id = o.id
          and exchange.buyer_confirmed_at is not null
          and exchange.seller_confirmed_at is not null
      )
      or (
        o.order_protocol_version = 2
        and o.terms_snapshot->'terms'->>'fulfillment' = 'on_campus'
        and exists (
        select 1 from marketplace_private.handoff_authorizations handoff_auth
        where handoff_auth.order_id = o.id
          and handoff_auth.redeemed_at = o.reservation_ended_at
          and handoff_auth.verified_by = o.seller_id
          and handoff_auth.verification_command is not null
        )
      )
    );
$$;

create or replace function marketplace_private.completed_order_facts(
  p_owner uuid, p_from timestamptz, p_until timestamptz
) returns table(
  order_id uuid, listing_origin_id uuid, seller_origin_id uuid,
  listing_channel text, shop_origin_id uuid, completed_at timestamptz,
  payment_mode text, payment_status text, currency text, unit_cost_cents bigint,
  sale_eligible boolean
)
language plpgsql stable set search_path = '' as $$
begin
  if p_owner is null or p_from is null or p_until is null
     or not isfinite(p_from) or not isfinite(p_until)
     or p_until <= p_from or p_until - p_from > interval '366 days' then
    raise exception 'Invalid fact range.' using errcode = '23514';
  end if;

  return query
  select
    o.id,
    o.listing_origin_id,
    o.seller_origin_id,
    case when o.listing_snapshot->>'listingChannel' in ('resale','shop')
      then o.listing_snapshot->>'listingChannel' else null end,
    null::uuid,
    o.reservation_ended_at,
    marketplace_private.payment_mode(o.terms_snapshot->'terms'),
    o.payment_status,
    o.listing_snapshot->>'currency',
    null::bigint,
    case
      when marketplace_private.payment_mode(o.terms_snapshot->'terms') = 'external'
        then marketplace_private.external_completed_sale_eligible(o)
      else o.payment_status = 'paid'
        and exists (
          select 1 from marketplace_private.order_protection protection
          where protection.order_id = o.id
            and protection.completed_at = o.reservation_ended_at
        )
    end
  from public.orders o
  where o.seller_origin_id = p_owner
    and o.lifecycle_status = 'completed'
    and o.reservation_ended_at >= p_from
    and o.reservation_ended_at < p_until
    and exists (
      select 1 from public.transaction_events event
      where event.order_id = o.id
        and event.event_type = 'order_completed'
        and event.created_at = o.reservation_ended_at
    );
end;
$$;

revoke all on function marketplace_private.external_completed_sale_eligible(public.orders)
  from public, anon, authenticated, service_role;

notify pgrst, 'reload schema';
commit;
