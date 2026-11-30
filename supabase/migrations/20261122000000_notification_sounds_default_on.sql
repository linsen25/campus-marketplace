-- New notification-preference records start with sound enabled. Existing rows
-- are intentionally not backfilled: an explicit historic opt-out stays off.
begin;

alter table public.notification_preferences
  alter column notification_sounds set default true;

create or replace function public.marketplace_notification_preferences()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  result jsonb;
begin
  if actor is null
    or not coalesce(marketplace_private.is_verified_user(), false) then
    raise exception 'Verified account required.' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'inApp', in_app_notifications,
    'sounds', notification_sounds,
    'email', email_notifications
  ) into result
  from public.notification_preferences
  where user_id = actor;

  return coalesce(result, '{"inApp":true,"sounds":true,"email":true}'::jsonb);
end;
$$;

create or replace function public.marketplace_set_notification_preference(
  p_key text,
  p_value boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null
    or not coalesce(marketplace_private.is_verified_user(), false) then
    raise exception 'Verified account required.' using errcode = '42501';
  end if;
  if p_key is null
    or p_key not in ('inApp', 'sounds', 'email')
    or p_value is null then
    raise exception 'Invalid preference.' using errcode = '23514';
  end if;

  insert into public.notification_preferences(
    user_id,
    in_app_notifications,
    notification_sounds,
    email_notifications
  )
  values(
    actor,
    case when p_key = 'inApp' then p_value else true end,
    case when p_key = 'sounds' then p_value else true end,
    case when p_key = 'email' then p_value else true end
  )
  on conflict(user_id) do update set
    in_app_notifications = case
      when p_key = 'inApp' then p_value
      else notification_preferences.in_app_notifications
    end,
    notification_sounds = case
      when p_key = 'sounds' then p_value
      else notification_preferences.notification_sounds
    end,
    email_notifications = case
      when p_key = 'email' then p_value
      else notification_preferences.email_notifications
    end;

  -- Retire unsent work; never erase sent audit or invalidate an active send lease.
  if p_key = 'email' and not p_value then
    update marketplace_private.notification_deliveries d
    set status = 'permanent_failure',
      last_error_code = 'notification_opt_out',
      lease_id = null,
      lease_until = null
    from public.notifications n
    where n.id = d.notification_id
      and n.recipient_user_id = actor
      and d.status in ('pending', 'retryable');
  end if;

  begin
    perform realtime.send(
      jsonb_build_object('changed', true, 'preferencesChanged', true),
      'notifications_changed',
      'marketplace:messages:' || actor,
      true
    );
  exception when others then
    null;
  end;

  return public.marketplace_notification_preferences();
end;
$$;

revoke all on function public.marketplace_notification_preferences(),
  public.marketplace_set_notification_preference(text, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.marketplace_notification_preferences(),
  public.marketplace_set_notification_preference(text, boolean)
  to authenticated;

commit;
