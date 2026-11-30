-- Server-authoritative read cursors for the two Orders workspaces.
-- Notification records remain the single event source; cursors only record
-- when one recipient last viewed Buying or Selling.
begin;

create table marketplace_private.order_workspace_unread_launch (
  singleton boolean primary key default true check (singleton),
  started_at timestamptz not null default clock_timestamp()
);

insert into marketplace_private.order_workspace_unread_launch (singleton)
values (true)
on conflict (singleton) do nothing;

create table marketplace_private.order_workspace_read_cursors (
  user_id uuid not null references public.profiles(id) on delete cascade,
  workspace text not null check (workspace in ('purchases', 'sales')),
  read_at timestamptz not null,
  primary key (user_id, workspace)
);

alter table marketplace_private.order_workspace_unread_launch enable row level security;
alter table marketplace_private.order_workspace_read_cursors enable row level security;
revoke all on marketplace_private.order_workspace_unread_launch,
  marketplace_private.order_workspace_read_cursors
from public, anon, authenticated, service_role;

create or replace function public.marketplace_order_workspace_unread()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  baseline timestamptz;
  purchases_count bigint := 0;
  sales_count bigint := 0;
begin
  if actor is null or not coalesce(marketplace_private.is_verified_user(), false) then
    raise exception 'Verified account required.' using errcode = '42501';
  end if;

  select started_at into baseline
  from marketplace_private.order_workspace_unread_launch
  where singleton;

  -- The launch boundary deliberately excludes all pre-feature history. A
  -- recipient who has not opened a workspace yet uses this fixed baseline;
  -- subsequent reads use that recipient/workspace cursor on every device.
  select
    count(*) filter (where workspace = 'purchases'),
    count(*) filter (where workspace = 'sales')
  into purchases_count, sales_count
  from (
    select
      case when o.buyer_id = actor then 'purchases' else 'sales' end as workspace
    from public.notifications n
    join public.orders o
      on n.destination->>'orderId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      and o.id = (n.destination->>'orderId')::uuid
    left join marketplace_private.order_workspace_read_cursors c
      on c.user_id = actor
      and c.workspace = case when o.buyer_id = actor then 'purchases' else 'sales' end
    where n.recipient_user_id = actor
      and n.read_at is null
      and n.destination->>'section' = 'orders'
      and actor in (o.buyer_id, o.seller_id)
      and n.created_at > coalesce(c.read_at, baseline)
  ) scoped;

  return jsonb_build_object(
    'purchases', coalesce(purchases_count, 0),
    'sales', coalesce(sales_count, 0)
  );
end;
$$;

create or replace function public.marketplace_mark_order_workspace_read(p_workspace text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null or not coalesce(marketplace_private.is_verified_user(), false) then
    raise exception 'Verified account required.' using errcode = '42501';
  end if;
  if p_workspace not in ('purchases', 'sales') then
    raise exception 'Invalid Orders workspace.' using errcode = '23514';
  end if;

  -- A cursor is intentionally independent from Notification Center read_at:
  -- viewing Buying must not mark Selling, or silently clear the inbox.
  insert into marketplace_private.order_workspace_read_cursors (
    user_id, workspace, read_at
  ) values (
    actor, p_workspace, clock_timestamp()
  )
  on conflict (user_id, workspace) do update
    set read_at = excluded.read_at;

  return public.marketplace_order_workspace_unread();
end;
$$;

revoke all on function public.marketplace_order_workspace_unread(),
  public.marketplace_mark_order_workspace_read(text)
from public, anon, authenticated, service_role;
grant execute on function public.marketplace_order_workspace_unread(),
  public.marketplace_mark_order_workspace_read(text)
to authenticated;

commit;
