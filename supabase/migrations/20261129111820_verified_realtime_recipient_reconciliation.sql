-- Reconcile Realtime with the verified-account access model used by Orders,
-- Messages, and Shop access.  This changes only private invalidation delivery:
-- durable Messages, Orders, RLS, and transaction state are untouched.
begin;

do $guard$
begin
  if to_regprocedure('marketplace_private.is_verified_user()') is null
     or to_regprocedure('realtime.send(jsonb,text,text,boolean)') is null
     or to_regprocedure('realtime.topic()') is null
     or to_regclass('realtime.messages') is null then
    raise exception 'Verified Realtime reconciliation prerequisites are missing.'
      using errcode = '55000';
  end if;
end;
$guard$;

-- Keep the existing per-user topic fence.  Only replace the legacy UWO-domain
-- predicate; a verified session can subscribe solely to its own topic.
drop policy if exists marketplace_messages_realtime_receive on realtime.messages;
create policy marketplace_messages_realtime_receive on realtime.messages
for select to authenticated using (
  extension = 'broadcast'
  and topic = 'marketplace:messages:' || (select auth.uid())::text
  and topic = (select realtime.topic())
  and coalesce((select marketplace_private.is_verified_user()), false)
);

drop policy if exists marketplace_messages_realtime_read_fence on realtime.messages;
create policy marketplace_messages_realtime_read_fence on realtime.messages
as restrictive for select to public using (
  case when topic like 'marketplace:messages:%' then
    case when (select auth.role()) = 'authenticated' then
      extension = 'broadcast'
      and topic = 'marketplace:messages:' || (select auth.uid())::text
      and topic = (select realtime.topic())
      and coalesce((select marketplace_private.is_verified_user()), false)
    else false end
  else true end
);

create or replace function marketplace_private.notify_message_realtime()
returns trigger language plpgsql security definer set search_path = '' as $$
declare recipient record;
begin
  for recipient in
    select members.id, members.role
    from public.conversations c
    cross join lateral (values (c.buyer_id, 'buying'), (c.seller_id, 'selling')) members(id,role)
    join auth.users u on u.id = members.id
    where c.id = new.conversation_id
      and u.email_confirmed_at is not null
  loop
    perform realtime.send(jsonb_build_object(
      'conversationId', new.conversation_id, 'role', recipient.role, 'scope', 'history'
    ), 'messages_changed', 'marketplace:messages:' || recipient.id::text, true);
  end loop;
  return new;
exception when others then
  raise log 'Messages Realtime notification skipped; SQLSTATE=%', sqlstate;
  return new;
end;
$$;

create or replace function marketplace_private.notify_conversation_realtime()
returns trigger language plpgsql security definer set search_path = '' as $$
declare recipient record; shared_change boolean := true;
begin
  if tg_op = 'UPDATE' then
    shared_change := row(new.last_message_sequence,new.last_message_at,new.listing_id,new.buyer_id,new.seller_id)
      is distinct from row(old.last_message_sequence,old.last_message_at,old.listing_id,old.buyer_id,old.seller_id);
  end if;
  for recipient in
    select members.id, members.role
    from (values (new.buyer_id, 'buying'), (new.seller_id, 'selling')) members(id,role)
    join auth.users u on u.id = members.id
    where u.email_confirmed_at is not null
  loop
    if not shared_change then
      if recipient.role = 'buying' and new.buyer_last_read_sequence = old.buyer_last_read_sequence then continue; end if;
      if recipient.role = 'selling' and new.seller_last_read_sequence = old.seller_last_read_sequence then continue; end if;
    end if;
    perform realtime.send(jsonb_build_object(
      'conversationId', new.id, 'role', recipient.role, 'scope', 'list'
    ), 'messages_changed', 'marketplace:messages:' || recipient.id::text, true);
  end loop;
  return new;
exception when others then
  raise log 'Messages Realtime notification skipped; SQLSTATE=%', sqlstate;
  return new;
end;
$$;

create or replace function marketplace_private.notify_order_history(p_conversation uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare recipient record;
begin
  for recipient in
    select members.id, members.role
    from public.conversations c
    cross join lateral (values (c.buyer_id, 'buying'), (c.seller_id, 'selling')) members(id,role)
    join auth.users u on u.id = members.id
    where c.id = p_conversation
      and u.email_confirmed_at is not null
  loop
    perform realtime.send(jsonb_build_object(
      'conversationId', p_conversation, 'role', recipient.role, 'scope', 'history'
    ), 'messages_changed', 'marketplace:messages:' || recipient.id::text, true);
  end loop;
exception when others then
  raise log 'Order invalidation skipped; SQLSTATE=%', sqlstate;
end;
$$;

revoke all on function marketplace_private.notify_message_realtime(),
  marketplace_private.notify_conversation_realtime(),
  marketplace_private.notify_order_history(uuid)
from public, anon, authenticated, service_role;

notify pgrst, 'reload schema';
commit;
