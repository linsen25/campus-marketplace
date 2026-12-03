-- Reversible administrator listing moderation. Depends on the report/admin/notification migrations.
-- This deliberately never cancels an offer or order: a listing with live commercial state is blocked.
begin;

alter table public.listings drop constraint listings_status_check;
alter table public.listings add constraint listings_status_check
  check (status in ('available','pending','reserved','sold','moderated'));

create table marketplace_private.admin_listing_moderation_states (
  listing_id uuid primary key references public.listings(id) on delete restrict,
  state text not null check (state in ('active','removed')),
  report_id uuid not null references marketplace_private.content_reports(id) on delete restrict,
  removed_at timestamptz,
  removed_by uuid references auth.users(id),
  removal_reason text,
  restored_at timestamptz,
  restored_by uuid references auth.users(id),
  restore_reason text,
  updated_at timestamptz not null default clock_timestamp(),
  check (
    (state='removed' and removed_at is not null and removed_by is not null and removal_reason is not null)
    or (state='active' and removed_at is not null and removed_by is not null and removal_reason is not null and restored_at is not null and restored_by is not null and restore_reason is not null)
  )
);
create table marketplace_private.admin_listing_moderation_actions (
  action_id uuid primary key,
  listing_id uuid not null references public.listings(id) on delete restrict,
  report_id uuid not null references marketplace_private.content_reports(id) on delete restrict,
  actor_id uuid not null references auth.users(id),
  action text not null check (action in ('remove','restore')),
  previous_status text not null check (previous_status in ('available','moderated')),
  next_status text not null check (next_status in ('available','moderated')),
  reason text not null check (char_length(btrim(reason)) between 1 and 1000),
  created_at timestamptz not null default clock_timestamp(),
  check ((action='remove' and previous_status='available' and next_status='moderated') or (action='restore' and previous_status='moderated' and next_status='available'))
);
create index admin_listing_moderation_actions_recent on marketplace_private.admin_listing_moderation_actions(created_at desc,action_id desc);
alter table marketplace_private.admin_listing_moderation_states enable row level security;
alter table marketplace_private.admin_listing_moderation_actions enable row level security;
revoke all on marketplace_private.admin_listing_moderation_states,marketplace_private.admin_listing_moderation_actions from public,anon,authenticated,service_role,uu_admin_operator;

-- A user cannot forge the private command by merely changing a listing status: this trigger requires
-- a matching private audit row, matching current admin actor, and a transaction-local action id.
create or replace function marketplace_private.protect_listing_publication() returns trigger
language plpgsql security definer set search_path='' as $fn$
declare moderation_action uuid; recorded marketplace_private.admin_listing_moderation_actions;
begin
  if tg_op = 'INSERT' then
    if new.published_at is not null or new.status <> 'available' then
      raise exception 'Create an unpublished available listing first.' using errcode = '23514';
    end if;
    return new;
  end if;
  if new.expected_image_count is distinct from old.expected_image_count then
    raise exception 'The creation image manifest is immutable.' using errcode = '23514';
  end if;
  if old.status = 'sold' and row(new.title,new.price_cents,new.description,new.condition,new.pickup_area,new.status)
    is distinct from row(old.title,old.price_cents,old.description,old.condition,old.pickup_area,old.status) then
    raise exception 'Sold listings cannot be edited.' using errcode = '23514';
  end if;
  if (old.status,new.status) in (('available','moderated'),('moderated','available')) then
    begin moderation_action:=current_setting('marketplace_private.admin_listing_moderation_action',true)::uuid;
    exception when invalid_text_representation then moderation_action:=null; end;
    select * into recorded from marketplace_private.admin_listing_moderation_actions a
      where a.action_id=moderation_action and a.listing_id=old.id and a.actor_id=auth.uid()
        and a.previous_status=old.status and a.next_status=new.status;
    if not found or not exists(select 1 from marketplace_private.admin_members m where m.user_id=auth.uid() and m.role='administrator') then
      raise exception 'Administrator moderation action required.' using errcode='42501';
    end if;
  elsif old.status='moderated' and new is distinct from old then
    raise exception 'Removed listings can only be restored by an administrator.' using errcode='42501';
  end if;
  if new.published_at is distinct from old.published_at then
    if old.published_at is not null or new.published_at is null or new.status <> 'available' then
      raise exception 'Publication cannot be reversed or changed.' using errcode = '23514';
    end if;
    perform marketplace_private.assert_listing_images_complete(new);
  elsif old.published_at is null and new.status <> 'available' then
    raise exception 'Publish before marking a listing sold.' using errcode = '23514';
  end if;
  return new;
end;$fn$;

create function marketplace_private.admin_listing_moderation_block(p_listing public.listings)
returns text language plpgsql stable security definer set search_path='' as $fn$
begin
  if p_listing.published_at is null or p_listing.status <> 'available' then return 'listing_not_removable'; end if;
  if p_listing.listing_channel='shop' and p_listing.archived_at is not null then return 'listing_archived'; end if;
  if exists(select 1 from public.order_requests r where r.listing_id=p_listing.id and r.protocol_version=2 and r.status='active') then return 'active_offer_exists'; end if;
  if exists(select 1 from public.orders o where o.listing_id=p_listing.id and (o.holds_listing or o.lifecycle_status='open')) then return 'open_order_exists'; end if;
  return null;
end;$fn$;
revoke all on function marketplace_private.admin_listing_moderation_block(public.listings) from public,anon,authenticated,service_role;

create function public.marketplace_admin_listing_moderation_status(p_report_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $fn$
declare access jsonb:=marketplace_private.admin_console_access(); r marketplace_private.content_reports; l public.listings; s marketplace_private.admin_listing_moderation_states; block_reason text;
begin
  if not (access->>'platform')::boolean or not (access->>'reports')::boolean then raise exception 'Administrator permission required.' using errcode='42501'; end if;
  select * into r from marketplace_private.content_reports x where x.id=p_report_id and x.target_kind='product' and x.status='upheld' and marketplace_private.admin_report_visible(x,auth.uid());
  if not found then raise exception 'Upheld product report unavailable.' using errcode='42501'; end if;
  select * into l from public.listings where id=r.target_id;
  if not found then raise exception 'Listing unavailable.' using errcode='23514'; end if;
  select * into s from marketplace_private.admin_listing_moderation_states where listing_id=l.id;
  block_reason:=case when l.status='available' then marketplace_private.admin_listing_moderation_block(l) else null end;
  return jsonb_build_object('reportId',r.id,'listingId',l.id,'status',case when l.status='moderated' then 'removed' else 'active' end,'canRemove',l.status='available' and block_reason is null,'canRestore',l.status='moderated','blockReason',block_reason,'removedAt',s.removed_at,'restoredAt',s.restored_at);
end;$fn$;

create function public.marketplace_admin_moderate_listing(p_report_id uuid,p_action_id uuid,p_action text,p_reason text) returns jsonb
language plpgsql security definer set search_path='' as $fn$
declare actor uuid:=auth.uid(); access jsonb:=marketplace_private.admin_console_access(); r marketplace_private.content_reports; l public.listings; prior marketplace_private.admin_listing_moderation_actions; reason_text text:=btrim(coalesce(p_reason,'')); block_reason text; now_at timestamptz:=clock_timestamp(); notification_type text;
begin
  if actor is null or not coalesce(marketplace_private.is_verified_user(),false) then raise exception 'Administrator permission required.' using errcode='42501'; end if;
  if not (access->>'platform')::boolean or not (access->>'reports')::boolean then raise exception 'Administrator permission required.' using errcode='42501'; end if;
  if p_report_id is null or p_action_id is null or p_action is null or p_action not in ('remove','restore') or char_length(reason_text) not between 1 and 1000 then raise exception 'Invalid listing moderation request.' using errcode='23514'; end if;
  perform pg_advisory_xact_lock(hashtextextended('admin-listing-moderation:'||p_action_id::text,0));
  select * into r from marketplace_private.content_reports x where x.id=p_report_id and x.target_kind='product' and x.status='upheld' and marketplace_private.admin_report_visible(x,actor) for share;
  if not found then raise exception 'Upheld product report unavailable.' using errcode='42501'; end if;
  select * into prior from marketplace_private.admin_listing_moderation_actions where action_id=p_action_id;
  if found then
    if prior.report_id<>r.id or prior.actor_id<>actor or prior.action<>p_action or prior.reason<>reason_text then raise exception 'Moderation action conflict.' using errcode='23505'; end if;
    return public.marketplace_admin_listing_moderation_status(p_report_id);
  end if;
  select * into l from public.listings where id=r.target_id for update;
  if not found then raise exception 'Listing unavailable.' using errcode='23514'; end if;
  if p_action='remove' then
    block_reason:=marketplace_private.admin_listing_moderation_block(l);
    if block_reason is not null then raise exception 'Listing cannot be removed: %',block_reason using errcode='23505'; end if;
    insert into marketplace_private.admin_listing_moderation_actions(action_id,listing_id,report_id,actor_id,action,previous_status,next_status,reason) values(p_action_id,l.id,r.id,actor,'remove','available','moderated',reason_text);
    perform set_config('marketplace_private.admin_listing_moderation_action',p_action_id::text,true);
    update public.listings set status='moderated',updated_at=now_at where id=l.id;
    insert into marketplace_private.admin_listing_moderation_states(listing_id,state,report_id,removed_at,removed_by,removal_reason,updated_at) values(l.id,'removed',r.id,now_at,actor,reason_text,now_at)
      on conflict(listing_id) do update set state='removed',report_id=excluded.report_id,removed_at=excluded.removed_at,removed_by=excluded.removed_by,removal_reason=excluded.removal_reason,updated_at=excluded.updated_at;
    notification_type:='listing_removed';
  else
    if l.status<>'moderated' then raise exception 'Listing is not removed.' using errcode='23505'; end if;
    if l.listing_channel='shop' and (l.archived_at is not null or not exists(select 1 from public.shops sh where sh.owner_id=l.seller_id and marketplace_private.public_shop_eligibility(l.seller_id) is not null)) then raise exception 'Shop is not eligible to restore this listing.' using errcode='23505'; end if;
    if l.listing_channel='shop' and exists(select 1 from marketplace_private.shop_inventory i where i.listing_id=l.id and i.on_hand_quantity-i.reserved_quantity<1) then raise exception 'Inventory is unavailable for this listing.' using errcode='23505'; end if;
    insert into marketplace_private.admin_listing_moderation_actions(action_id,listing_id,report_id,actor_id,action,previous_status,next_status,reason) values(p_action_id,l.id,r.id,actor,'restore','moderated','available',reason_text);
    perform set_config('marketplace_private.admin_listing_moderation_action',p_action_id::text,true);
    update public.listings set status='available',updated_at=now_at where id=l.id;
    update marketplace_private.admin_listing_moderation_states set state='active',restored_at=now_at,restored_by=actor,restore_reason=reason_text,updated_at=now_at where listing_id=l.id;
    notification_type:='listing_restored';
  end if;
  perform marketplace_private.emit_authoritative_notification('listing-moderation:'||l.id::text||':'||p_action_id::text,notification_type,l.seller_id,case when p_action='remove' then 'ACTION_REQUIRED' else 'INFORMATIONAL' end,jsonb_build_object('section','system','listingId',l.id,'listingTitle',left(l.title,120)),now_at);
  return public.marketplace_admin_listing_moderation_status(p_report_id);
end;$fn$;

create or replace function public.marketplace_admin_report_audit(p_limit integer,p_cursor_at timestamptz,p_cursor_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare access jsonb:=marketplace_private.admin_console_access(); result jsonb;
begin
 if not (access->>'audit')::boolean then raise exception 'Audit permission required.' using errcode='42501'; end if;
 if p_limit is null or p_limit not between 1 and 50 or (p_cursor_at is null)<>(p_cursor_id is null) or (p_cursor_at is not null and not isfinite(p_cursor_at)) then raise exception 'Invalid audit page.' using errcode='23514'; end if;
 with events as (
  select d.report_id as id,r.target_kind "targetKind",r.target_name "targetName",d.moderator_id "moderatorId",d.decision,d.note,d.decided_at "decidedAt",null::text communication,null::text moderation_action
  from marketplace_private.content_report_decisions d join marketplace_private.content_reports r on r.id=d.report_id where marketplace_private.admin_report_visible(r,auth.uid())
  union all select c.id,r.target_kind,r.target_name,c.actor_id,null::text,c.message,c.created_at,c.kind,null::text from marketplace_private.report_communications c join marketplace_private.content_reports r on r.id=c.report_id where marketplace_private.admin_report_visible(r,auth.uid())
  union all select a.action_id,r.target_kind,r.target_name,a.actor_id,null::text,a.reason,a.created_at,null::text,a.action from marketplace_private.admin_listing_moderation_actions a join marketplace_private.content_reports r on r.id=a.report_id where marketplace_private.admin_report_visible(r,auth.uid())
 ), candidates as (select * from events where p_cursor_at is null or ("decidedAt",id)<(p_cursor_at,p_cursor_id) order by "decidedAt" desc,id desc limit p_limit+1), numbered as (select c.*,row_number() over(order by "decidedAt" desc,id desc) rn from candidates c)
 select jsonb_build_object('access',access,'rows',coalesce(jsonb_agg(to_jsonb(n)-'rn' order by rn) filter(where rn<=p_limit),'[]'::jsonb),'next',case when count(*)>p_limit then (select jsonb_build_object('at',"decidedAt",'id',id) from numbered where rn=p_limit) else null end) into result from numbered n;
 return result;
end;$fn$;

revoke all on function public.marketplace_admin_listing_moderation_status(uuid),public.marketplace_admin_moderate_listing(uuid,uuid,text,text) from public,anon,authenticated,service_role,uu_admin_operator;
grant execute on function public.marketplace_admin_listing_moderation_status(uuid),public.marketplace_admin_moderate_listing(uuid,uuid,text,text) to uu_admin_operator;
revoke all on function public.marketplace_admin_report_audit(integer,timestamptz,uuid) from public,anon,service_role;
notify pgrst,'reload schema';
commit;
