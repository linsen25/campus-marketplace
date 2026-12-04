-- Reversible administrator sanctions for Shops and marketplace transaction admission.
-- Deliberately independent of membership suspension, Auth bans, Orders, refunds and disputes.
begin;

create table marketplace_private.admin_shop_moderation_states (
  shop_id uuid primary key references public.shops(id) on delete restrict,
  owner_id uuid not null references public.profiles(id) on delete restrict,
  state text not null check (state in ('active','paused')),
  report_id uuid not null references marketplace_private.content_reports(id) on delete restrict,
  paused_at timestamptz,
  paused_by uuid references auth.users(id),
  pause_reason text,
  resumed_at timestamptz,
  resumed_by uuid references auth.users(id),
  resume_reason text,
  updated_at timestamptz not null default clock_timestamp(),
  check ((state='paused' and paused_at is not null and paused_by is not null and pause_reason is not null)
      or (state='active' and paused_at is not null and paused_by is not null and pause_reason is not null and resumed_at is not null and resumed_by is not null and resume_reason is not null))
);
create table marketplace_private.admin_transaction_restriction_states (
  user_id uuid primary key references public.profiles(id) on delete restrict,
  state text not null check (state in ('active','restricted')),
  report_id uuid not null references marketplace_private.content_reports(id) on delete restrict,
  restricted_at timestamptz,
  restricted_by uuid references auth.users(id),
  restriction_reason text,
  restored_at timestamptz,
  restored_by uuid references auth.users(id),
  restore_reason text,
  updated_at timestamptz not null default clock_timestamp(),
  check ((state='restricted' and restricted_at is not null and restricted_by is not null and restriction_reason is not null)
      or (state='active' and restricted_at is not null and restricted_by is not null and restriction_reason is not null and restored_at is not null and restored_by is not null and restore_reason is not null))
);
create table marketplace_private.admin_subject_moderation_actions (
  action_id uuid primary key,
  report_id uuid not null references marketplace_private.content_reports(id) on delete restrict,
  actor_id uuid not null references auth.users(id),
  subject_kind text not null check(subject_kind in ('shop','seller')),
  subject_id uuid not null,
  action text not null check(action in ('pause','resume','restrict','restore')),
  reason text not null check(char_length(btrim(reason)) between 1 and 1000),
  created_at timestamptz not null default clock_timestamp(),
  unique(report_id, action_id)
);
create index admin_subject_moderation_actions_recent on marketplace_private.admin_subject_moderation_actions(created_at desc,action_id desc);
alter table marketplace_private.admin_shop_moderation_states enable row level security;
alter table marketplace_private.admin_transaction_restriction_states enable row level security;
alter table marketplace_private.admin_subject_moderation_actions enable row level security;
revoke all on marketplace_private.admin_shop_moderation_states,marketplace_private.admin_transaction_restriction_states,marketplace_private.admin_subject_moderation_actions from public,anon,authenticated,service_role,uu_admin_operator;

create function marketplace_private.admin_shop_paused(p_owner uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from marketplace_private.admin_shop_moderation_states s where s.owner_id=p_owner and s.state='paused')
$$;
create function marketplace_private.admin_transaction_restricted(p_user uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from marketplace_private.admin_transaction_restriction_states s where s.user_id=p_user and s.state='restricted')
$$;
revoke all on function marketplace_private.admin_shop_paused(uuid),marketplace_private.admin_transaction_restricted(uuid) from public,anon,authenticated,service_role;

-- Preserve approved/billing eligibility but make a separate administrator pause authoritative.
create or replace function marketplace_private.is_shop_operator(p_owner_id uuid)
returns boolean language sql stable security definer set search_path=''
as $$
 select not marketplace_private.admin_shop_paused(p_owner_id) and
   (coalesce(marketplace_private.is_shop_approved(p_owner_id),false)
    or coalesce((marketplace_private.shop_entitlements(p_owner_id,statement_timestamp())->>'canOperateShop')::boolean,false))
$$;
create or replace function marketplace_private.public_shop_eligibility(p_owner uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select case when marketplace_private.is_shop_operator(p_owner)
   and exists(select 1 from public.profiles p where p.id=p_owner and p.username ~ '^[A-Za-z0-9_]{3,20}$')
 then jsonb_build_object('badgeTier',case when marketplace_private.is_shop_approved(p_owner) then null else e->>'effectiveTier' end,
   'refreshAfterMs',case when marketplace_private.is_shop_approved(p_owner) then 30000 else greatest(100,least(30000,floor(extract(epoch from ((e->>'nextBoundaryAt')::timestamptz-statement_timestamp()))*1000)))::integer end)
 else null end
 from (select marketplace_private.shop_entitlements(p_owner,statement_timestamp()) e) q
$$;
revoke all on function marketplace_private.is_shop_operator(uuid),marketplace_private.public_shop_eligibility(uuid) from public,anon,authenticated,service_role;
-- Retain the pre-existing private helper ACL: callers use it through existing
-- SECURITY DEFINER paths, while authenticated/server code can retain the
-- explicitly granted compatibility call surface.
grant execute on function marketplace_private.is_shop_operator(uuid) to authenticated,service_role;

-- Preserve the current hosted Resale-only direct public table boundary.
-- Shop public products, images and Favorites are controlled by the existing
-- SECURITY DEFINER projections using public_shop_eligibility; do not expose
-- Shop rows directly or call a private, revoked helper inside public RLS.
drop policy if exists listings_public_read on public.listings;
create policy listings_public_read on public.listings for select using (
 published_at is not null and status='available' and listing_channel='resale' and archived_at is null
);
-- Keep the hosted image policy unchanged in substance. Its listing subquery
-- observes the caller's existing Listing SELECT policies.
drop policy if exists images_public_read on public.listing_images;
create policy images_public_read on public.listing_images for select using (
 ready and exists(select 1 from public.listings l where l.id=listing_id and l.published_at is not null and l.status='available' and l.archived_at is null)
);

-- New listings and direct changes are denied only for the restricted actor; terminal server flows are not blocked.
create function marketplace_private.guard_admin_restricted_listing() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='INSERT' and marketplace_private.admin_transaction_restricted(new.seller_id) then
  raise exception 'New marketplace listings are restricted for this account.' using errcode='42501';
 end if;
 -- Do not obstruct server-owned reservation, terminal settlement or moderation
 -- transitions. A restricted seller is only blocked from ordinary authoring /
 -- publishing changes made under their own authenticated identity.
 if tg_op='UPDATE' and auth.uid()=new.seller_id
   and marketplace_private.admin_transaction_restricted(new.seller_id)
   and row(new.title,new.description,new.price_cents,new.currency,new.category,new.subcategory,new.condition,
           new.pickup_area,new.preferred_payment_mode,new.preferred_fulfillment,new.preferred_delivery_method,
           new.preferred_destination_ref,new.preferred_delivery_area,new.meeting_area,new.meeting_location,
           new.meeting_location_provider,new.meeting_place_id,new.meeting_location_detail,
           new.estimated_delivery_fee_cents,new.published_at)
       is distinct from
       row(old.title,old.description,old.price_cents,old.currency,old.category,old.subcategory,old.condition,
           old.pickup_area,old.preferred_payment_mode,old.preferred_fulfillment,old.preferred_delivery_method,
           old.preferred_destination_ref,old.preferred_delivery_area,old.meeting_area,old.meeting_location,
           old.meeting_location_provider,old.meeting_place_id,old.meeting_location_detail,
           old.estimated_delivery_fee_cents,old.published_at) then
  raise exception 'New marketplace listings are restricted for this account.' using errcode='42501';
 end if;
 return new;
end $$;
create trigger aaa_admin_restricted_listing before insert or update on public.listings for each row execute function marketplace_private.guard_admin_restricted_listing();

-- Offer and Order creation are the shared, RLS-independent transaction boundary for buyer and seller restrictions.
create function marketplace_private.guard_admin_restricted_transaction() returns trigger
language plpgsql security definer set search_path='' as $$
declare buyer uuid:=new.buyer_id; seller uuid:=new.seller_id; source public.listings; shop public.shops;
begin
 -- Serialize admission with a concurrent administrator restriction.  The sort
 -- prevents reciprocal Buyer/Seller requests from deadlocking.
 if buyer::text <= seller::text then
  perform pg_advisory_xact_lock(hashtextextended('admin-transaction-admission:'||buyer::text,0));
  if seller is distinct from buyer then perform pg_advisory_xact_lock(hashtextextended('admin-transaction-admission:'||seller::text,0)); end if;
 else
  perform pg_advisory_xact_lock(hashtextextended('admin-transaction-admission:'||seller::text,0));
  perform pg_advisory_xact_lock(hashtextextended('admin-transaction-admission:'||buyer::text,0));
 end if;
 if marketplace_private.admin_transaction_restricted(buyer) or marketplace_private.admin_transaction_restricted(seller) then
  raise exception 'New marketplace transactions are restricted for this account.' using errcode='42501';
 end if;
 -- Share the Listing -> Shop lock ordering used by the Shop admission guard.
 -- The moderation RPC takes the Shop FOR UPDATE lock, so no new Shop offer or
 -- order can race a completed pause decision after its eligibility check.
 if new.listing_id is not null then
  select * into source from public.listings where id=new.listing_id for share;
  if source.id is not null and source.listing_channel='shop' then
   select * into shop from public.shops where owner_id=source.seller_id for key share;
   if shop.id is not null and marketplace_private.admin_shop_paused(source.seller_id) then
    raise exception 'New Shop transactions are unavailable while the Shop is paused.' using errcode='42501';
   end if;
  end if;
 end if;
 return new;
end $$;
create trigger aaa_admin_restricted_offer before insert on public.order_requests for each row execute function marketplace_private.guard_admin_restricted_transaction();
create trigger aaa_admin_restricted_order before insert on public.orders for each row execute function marketplace_private.guard_admin_restricted_transaction();
revoke all on function marketplace_private.guard_admin_restricted_listing(),marketplace_private.guard_admin_restricted_transaction() from public,anon,authenticated,service_role;

create function marketplace_private.admin_shop_moderation_block(p_owner uuid) returns text
language plpgsql stable security definer set search_path='' as $$
begin
 if exists(select 1 from public.order_requests r join public.listings l on l.id=r.listing_id where l.seller_id=p_owner and l.listing_channel='shop' and r.protocol_version=2 and r.status='active') then return 'active_offer_exists'; end if;
 if exists(select 1 from public.orders o join public.listings l on l.id=o.listing_id where l.seller_id=p_owner and l.listing_channel='shop' and (o.holds_listing or o.lifecycle_status='open')) then return 'open_order_exists'; end if;
 return null;
end $$;
revoke all on function marketplace_private.admin_shop_moderation_block(uuid) from public,anon,authenticated,service_role;

create function public.marketplace_admin_subject_moderation_status(p_report_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare access jsonb:=marketplace_private.admin_console_access(); r marketplace_private.content_reports; sh public.shops; block_reason text;
begin
 if not coalesce((access->>'platform')::boolean,false) or not coalesce((access->>'reports')::boolean,false) then raise exception 'Administrator permission required.' using errcode='42501'; end if;
 select * into r from marketplace_private.content_reports x where x.id=p_report_id and x.target_kind in ('shop','seller') and x.status='upheld' and marketplace_private.admin_report_visible(x,auth.uid());
 if not found then raise exception 'Upheld Shop or Seller report unavailable.' using errcode='42501'; end if;
 if r.target_kind='shop' then
  select * into sh from public.shops where id=r.target_id and owner_id=r.target_owner_id;
  if not found then raise exception 'Shop unavailable.' using errcode='23514'; end if;
  block_reason:=case when not marketplace_private.admin_shop_paused(sh.owner_id) then marketplace_private.admin_shop_moderation_block(sh.owner_id) else null end;
  return jsonb_build_object('reportId',r.id,'subjectKind','shop','subjectId',sh.id,'status',case when marketplace_private.admin_shop_paused(sh.owner_id) then 'paused' else 'active' end,'canRestrict',not marketplace_private.admin_shop_paused(sh.owner_id) and block_reason is null,'canRestore',marketplace_private.admin_shop_paused(sh.owner_id),'blockReason',block_reason);
 end if;
 return jsonb_build_object('reportId',r.id,'subjectKind','seller','subjectId',r.target_owner_id,'status',case when marketplace_private.admin_transaction_restricted(r.target_owner_id) then 'restricted' else 'active' end,'canRestrict',not marketplace_private.admin_transaction_restricted(r.target_owner_id),'canRestore',marketplace_private.admin_transaction_restricted(r.target_owner_id),'blockReason',null);
end $$;

create function public.marketplace_admin_moderate_subject(p_report_id uuid,p_action_id uuid,p_action text,p_reason text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); access jsonb:=marketplace_private.admin_console_access(); r marketplace_private.content_reports; prior marketplace_private.admin_subject_moderation_actions; sh public.shops; reason_text text:=btrim(coalesce(p_reason,'')); now_at timestamptz:=clock_timestamp(); notification_type text; block_reason text;
begin
 if actor is null or not coalesce(marketplace_private.is_verified_user(),false) or not coalesce((access->>'platform')::boolean,false) or not coalesce((access->>'reports')::boolean,false) then raise exception 'Administrator permission required.' using errcode='42501'; end if;
 if p_report_id is null or p_action_id is null or p_action is null or p_action not in ('pause','resume','restrict','restore') or char_length(reason_text) not between 1 and 1000 then raise exception 'Invalid subject moderation request.' using errcode='23514'; end if;
 perform pg_advisory_xact_lock(hashtextextended('admin-subject-moderation:'||p_action_id::text,0));
 select * into r from marketplace_private.content_reports x where x.id=p_report_id and x.target_kind in ('shop','seller') and x.status='upheld' and marketplace_private.admin_report_visible(x,actor) for share;
 if not found then raise exception 'Upheld Shop or Seller report unavailable.' using errcode='42501'; end if;
 select * into prior from marketplace_private.admin_subject_moderation_actions where action_id=p_action_id;
 if found then
  if prior.report_id<>r.id or prior.actor_id<>actor or prior.action<>p_action or prior.reason<>reason_text then raise exception 'Moderation action conflict.' using errcode='23505'; end if;
  return public.marketplace_admin_subject_moderation_status(p_report_id);
 end if;
 if r.target_kind='shop' then
  if p_action not in ('pause','resume') then raise exception 'Invalid Shop moderation action.' using errcode='23514'; end if;
  select * into sh from public.shops where id=r.target_id and owner_id=r.target_owner_id for update;
  if not found then raise exception 'Shop unavailable.' using errcode='23514'; end if;
  if p_action='pause' then
   if marketplace_private.admin_shop_paused(sh.owner_id) then raise exception 'Shop is already paused.' using errcode='23505'; end if;
   block_reason:=marketplace_private.admin_shop_moderation_block(sh.owner_id); if block_reason is not null then raise exception 'Shop cannot be paused: %',block_reason using errcode='23505'; end if;
   insert into marketplace_private.admin_subject_moderation_actions(action_id,report_id,actor_id,subject_kind,subject_id,action,reason) values(p_action_id,r.id,actor,'shop',sh.id,'pause',reason_text);
   insert into marketplace_private.admin_shop_moderation_states(shop_id,owner_id,state,report_id,paused_at,paused_by,pause_reason,updated_at) values(sh.id,sh.owner_id,'paused',r.id,now_at,actor,reason_text,now_at) on conflict(shop_id) do update set state='paused',report_id=excluded.report_id,paused_at=excluded.paused_at,paused_by=excluded.paused_by,pause_reason=excluded.pause_reason,updated_at=excluded.updated_at;
   notification_type:='shop_paused';
  else
   if not marketplace_private.admin_shop_paused(sh.owner_id) then raise exception 'Shop is not paused.' using errcode='23505'; end if;
   insert into marketplace_private.admin_subject_moderation_actions(action_id,report_id,actor_id,subject_kind,subject_id,action,reason) values(p_action_id,r.id,actor,'shop',sh.id,'resume',reason_text);
   update marketplace_private.admin_shop_moderation_states set state='active',resumed_at=now_at,resumed_by=actor,resume_reason=reason_text,updated_at=now_at where shop_id=sh.id;
   notification_type:='shop_resumed';
  end if;
  perform marketplace_private.emit_authoritative_notification('shop-moderation:'||sh.id::text||':'||p_action_id::text,notification_type,sh.owner_id,case when p_action='pause' then 'ACTION_REQUIRED' else 'INFORMATIONAL' end,jsonb_build_object('section','system','shopId',sh.id,'shopName',left(sh.name,120)),now_at);
 else
  if p_action not in ('restrict','restore') then raise exception 'Invalid Seller moderation action.' using errcode='23514'; end if;
  perform pg_advisory_xact_lock(hashtextextended('admin-transaction-admission:'||r.target_owner_id::text,0));
  if p_action='restrict' then
   if marketplace_private.admin_transaction_restricted(r.target_owner_id) then raise exception 'Seller is already restricted.' using errcode='23505'; end if;
   insert into marketplace_private.admin_subject_moderation_actions(action_id,report_id,actor_id,subject_kind,subject_id,action,reason) values(p_action_id,r.id,actor,'seller',r.target_owner_id,'restrict',reason_text);
   insert into marketplace_private.admin_transaction_restriction_states(user_id,state,report_id,restricted_at,restricted_by,restriction_reason,updated_at) values(r.target_owner_id,'restricted',r.id,now_at,actor,reason_text,now_at) on conflict(user_id) do update set state='restricted',report_id=excluded.report_id,restricted_at=excluded.restricted_at,restricted_by=excluded.restricted_by,restriction_reason=excluded.restriction_reason,updated_at=excluded.updated_at;
   notification_type:='transaction_restricted';
  else
   if not marketplace_private.admin_transaction_restricted(r.target_owner_id) then raise exception 'Seller is not restricted.' using errcode='23505'; end if;
   insert into marketplace_private.admin_subject_moderation_actions(action_id,report_id,actor_id,subject_kind,subject_id,action,reason) values(p_action_id,r.id,actor,'seller',r.target_owner_id,'restore',reason_text);
   update marketplace_private.admin_transaction_restriction_states set state='active',restored_at=now_at,restored_by=actor,restore_reason=reason_text,updated_at=now_at where user_id=r.target_owner_id;
   notification_type:='transaction_restriction_lifted';
  end if;
  perform marketplace_private.emit_authoritative_notification('seller-moderation:'||r.target_owner_id::text||':'||p_action_id::text,notification_type,r.target_owner_id,case when p_action='restrict' then 'ACTION_REQUIRED' else 'INFORMATIONAL' end,jsonb_build_object('section','system'),now_at);
 end if;
 return public.marketplace_admin_subject_moderation_status(p_report_id);
end $$;

-- Keep the existing consolidated Admin audit cursor and ordering contract while
-- exposing the immutable Shop/User sanction actions beside listing actions.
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
  union all select a.action_id,r.target_kind,r.target_name,a.actor_id,null::text,a.reason,a.created_at,null::text,a.action from marketplace_private.admin_subject_moderation_actions a join marketplace_private.content_reports r on r.id=a.report_id where marketplace_private.admin_report_visible(r,auth.uid())
 ), candidates as (select * from events where p_cursor_at is null or ("decidedAt",id)<(p_cursor_at,p_cursor_id) order by "decidedAt" desc,id desc limit p_limit+1), numbered as (select c.*,row_number() over(order by "decidedAt" desc,id desc) rn from candidates c)
 select jsonb_build_object('access',access,'rows',coalesce(jsonb_agg(to_jsonb(n)-'rn' order by rn) filter(where rn<=p_limit),'[]'::jsonb),'next',case when count(*)>p_limit then (select jsonb_build_object('at',"decidedAt",'id',id) from numbered where rn=p_limit) else null end) into result from numbered n;
 return result;
end;$fn$;

revoke all on function public.marketplace_admin_subject_moderation_status(uuid),public.marketplace_admin_moderate_subject(uuid,uuid,text,text) from public,anon,authenticated,service_role,uu_admin_operator;
grant execute on function public.marketplace_admin_subject_moderation_status(uuid),public.marketplace_admin_moderate_subject(uuid,uuid,text,text) to uu_admin_operator;
revoke all on function public.marketplace_admin_report_audit(integer,timestamptz,uuid) from public,anon,service_role;
create or replace function public.marketplace_admin_directory(p_kind text,p_search text,p_limit integer,p_cursor_at timestamptz,p_cursor_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare access jsonb:=marketplace_private.admin_console_access(); result jsonb; needle text:=lower(btrim(coalesce(p_search,'')));
begin
 if not (access->>'platform')::boolean then raise exception 'Administrator required.' using errcode='42501'; end if;
 if p_kind is null or p_kind not in ('listings','shops','users') or char_length(needle)>100 or p_limit is null or p_limit not between 1 and 50 or (p_cursor_at is null)<>(p_cursor_id is null) or (p_cursor_at is not null and not isfinite(p_cursor_at)) then raise exception 'Invalid directory request.' using errcode='23514'; end if;
 with candidates as (
  select l.id,l.title name,coalesce(p.username,p.display_name,'UU member') owner,l.category context,case when l.archived_at is not null then 'archived' when l.published_at is null then 'draft' else l.status end status,l.listing_channel channel,l.price_cents "priceCents",l.currency,l.created_at "createdAt",null::bigint "listingCount",null::boolean verified,null::boolean "uwoVerified",'product' report_kind
  from public.listings l join public.profiles p on p.id=l.seller_id where p_kind='listings'
  union all
  select s.id,s.name,coalesce(p.username,p.display_name,'UU member'),s.category,'registered',null,null,null,s.created_at,(select count(*) from public.listings l where l.seller_id=s.owner_id and l.listing_channel='shop'),null,null,'shop'
  from public.shops s join public.profiles p on p.id=s.owner_id where p_kind='shops'
  union all
  select p.id,coalesce(p.username,p.display_name,'UU member'),null,null,case when u.email_confirmed_at is not null then 'verified' else 'unverified' end,null,null,null,p.created_at,(select count(*) from public.listings l where l.seller_id=p.id),u.email_confirmed_at is not null,p.uwo_email_verified,'seller'
  from public.profiles p join auth.users u on u.id=p.id where p_kind='users'
 ), limited as (
  select c.* from candidates c where (needle='' or strpos(lower(concat_ws(' ',c.name,c.owner,c.context,c.id::text)),needle)>0) and (p_cursor_at is null or (c."createdAt",c.id)<(p_cursor_at,p_cursor_id))
  order by c."createdAt" desc,c.id desc limit p_limit+1
 ), numbered as (select l.*,row_number() over(order by "createdAt" desc,id desc) rn from limited l), decorated as (
  select n.*,case n.report_kind
    when 'product' then coalesce((select state from marketplace_private.admin_listing_moderation_states where listing_id=n.id),'active')
    when 'shop' then coalesce((select state from marketplace_private.admin_shop_moderation_states where shop_id=n.id),'active')
    when 'seller' then coalesce((select state from marketplace_private.admin_transaction_restriction_states where user_id=n.id),'active')
   end "moderationStatus",case when (access->>'reports')::boolean then (select count(*) from marketplace_private.content_reports r where r.target_kind=n.report_kind and r.target_id=n.id and r.status='pending' and marketplace_private.admin_report_visible(r,auth.uid())) else null end "pendingReports" from numbered n
 )
 select jsonb_build_object('access',access,'kind',p_kind,'rows',coalesce(jsonb_agg(to_jsonb(d)-'rn'-'report_kind' order by rn) filter(where rn<=p_limit),'[]'::jsonb),'next',case when count(*)>p_limit then (select jsonb_build_object('at',"createdAt",'id',id) from numbered where rn=p_limit) else null end) into result from decorated d;
 return result;
end;$fn$;

-- Directory report selector: no evidence, reporter identity, or general report search.
create function public.marketplace_admin_moderation_reports(p_target_kind text,p_target_id uuid,p_limit integer,p_cursor_at timestamptz,p_cursor_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare access jsonb:=marketplace_private.admin_console_access(); result jsonb; target_owner uuid;
begin
 if not coalesce((access->>'platform')::boolean,false) or not coalesce((access->>'reports')::boolean,false) then raise exception 'Administrator and report permission required.' using errcode='42501'; end if;
 if p_target_kind is null or p_target_kind not in ('product','shop','seller') or p_target_id is null or p_limit is null or p_limit not between 1 and 50 or (p_cursor_at is null)<>(p_cursor_id is null) or (p_cursor_at is not null and not isfinite(p_cursor_at)) then raise exception 'Invalid moderation report page.' using errcode='23514'; end if;
 if p_target_kind='product' then select seller_id into target_owner from public.listings where id=p_target_id;
 elsif p_target_kind='shop' then select owner_id into target_owner from public.shops where id=p_target_id;
 else select id into target_owner from public.profiles where id=p_target_id; end if;
 if target_owner is null then raise exception 'Target unavailable.' using errcode='23514'; end if;
 with candidates as (
  select r.id,r.target_kind "targetKind",r.target_id "targetId",r.reason,r.status,d.decided_at "decidedAt"
  from marketplace_private.content_reports r join marketplace_private.content_report_decisions d on d.report_id=r.id
  where r.target_kind=p_target_kind and r.target_id=p_target_id and r.target_owner_id=target_owner and r.status='upheld' and d.decision='upheld' and marketplace_private.admin_report_visible(r,auth.uid())
  and (p_cursor_at is null or (d.decided_at,r.id)<(p_cursor_at,p_cursor_id))
  order by d.decided_at desc,r.id desc limit p_limit+1
 ), numbered as (select c.*,row_number() over(order by "decidedAt" desc,id desc) rn from candidates c)
 select jsonb_build_object('access',access,'targetKind',p_target_kind,'targetId',p_target_id,'rows',coalesce(jsonb_agg(to_jsonb(n)-'rn' order by rn) filter(where rn<=p_limit),'[]'::jsonb),'next',case when count(*)>p_limit then (select jsonb_build_object('at',"decidedAt",'id',id) from numbered where rn=p_limit) else null end) into result from numbered n;
 return result;
end;$fn$;
revoke all on function public.marketplace_admin_moderation_reports(text,uuid,integer,timestamptz,uuid) from public,anon,authenticated,service_role,uu_admin_operator;
grant execute on function public.marketplace_admin_moderation_reports(text,uuid,integer,timestamptz,uuid) to uu_admin_operator;

notify pgrst,'reload schema';
commit;
