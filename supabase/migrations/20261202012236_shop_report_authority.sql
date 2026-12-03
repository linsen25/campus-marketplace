-- Shop reporting, independent of billing, reviews, conversations and orders.
begin;
create table marketplace_private.shop_reports (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null,
  shop_owner_id uuid not null,
  shop_name text not null,
  reporter_id uuid not null,
  action_id uuid not null,
  reason text not null check (reason in ('fraud','prohibited_products','misleading','harassment','other')),
  details text not null default '' check (char_length(details)<=1000),
  status text not null default 'pending' check (status in ('pending','dismissed','upheld')),
  created_at timestamptz not null default clock_timestamp(),
  unique (reporter_id,action_id),
  check (shop_owner_id<>reporter_id)
);
-- IDs are historical snapshots, deliberately not cascading with account/shop deletion.
create unique index shop_reports_one_pending on marketplace_private.shop_reports(reporter_id,shop_id) where status='pending';
create index shop_reports_reporter_time on marketplace_private.shop_reports(reporter_id,created_at desc);
create index shop_reports_queue on marketplace_private.shop_reports(status,created_at,id);
create table marketplace_private.shop_report_moderators (
  user_id uuid primary key references auth.users(id) on delete cascade,
  granted_at timestamptz not null default clock_timestamp()
);
create table marketplace_private.shop_report_decisions (
  report_id uuid primary key references marketplace_private.shop_reports(id),
  moderator_id uuid not null,
  decision text not null check (decision in ('dismissed','upheld')),
  note text not null check (char_length(note) between 1 and 1000),
  decided_at timestamptz not null default clock_timestamp()
);
alter table marketplace_private.shop_reports enable row level security;
alter table marketplace_private.shop_report_moderators enable row level security;
alter table marketplace_private.shop_report_decisions enable row level security;
revoke all on marketplace_private.shop_reports,marketplace_private.shop_report_moderators,marketplace_private.shop_report_decisions from public,anon,authenticated,service_role;

create function public.marketplace_submit_shop_report(p_shop_id uuid,p_action_id uuid,p_reason text,p_details text)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare
  actor uuid:=auth.uid();
  target public.shops;
  prior marketplace_private.shop_reports;
  normalized text:=btrim(coalesce(p_details,''));
begin
  if actor is null or not coalesce(marketplace_private.is_verified_user(),false) then
    raise exception 'Verified account required.' using errcode='42501';
  end if;
  if p_shop_id is null or p_action_id is null or p_reason is null
    or p_reason not in ('fraud','prohibited_products','misleading','harassment','other')
    or char_length(normalized)>1000 then
    raise exception 'Invalid report fields.' using errcode='23514';
  end if;
  -- Serialize retries and the per-account rolling quota, including different shops.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('uu-shop-report:'||actor::text,0));
  select * into prior from marketplace_private.shop_reports where reporter_id=actor and action_id=p_action_id;
  if found then
    if prior.shop_id<>p_shop_id or prior.reason<>p_reason or prior.details<>normalized then
      raise exception 'Report command conflict.' using errcode='23505';
    end if;
    return jsonb_build_object('reportId',prior.id,'outcome','received');
  end if;
  select * into target from public.shops where id=p_shop_id for share;
  if not found or target.owner_id=actor or marketplace_private.public_shop_eligibility(target.owner_id) is null then
    raise exception 'Another publicly available Shop is required.' using errcode='23514';
  end if;
  select * into prior from marketplace_private.shop_reports where reporter_id=actor and shop_id=p_shop_id and status='pending';
  if found then return jsonb_build_object('reportId',prior.id,'outcome','already_pending'); end if;
  if (select count(*) from marketplace_private.shop_reports where reporter_id=actor and created_at>=clock_timestamp()-interval '24 hours')>=5 then
    raise exception 'Report limit reached.' using errcode='P0001';
  end if;
  insert into marketplace_private.shop_reports(shop_id,shop_owner_id,shop_name,reporter_id,action_id,reason,details)
    values(target.id,target.owner_id,target.name,actor,p_action_id,p_reason,normalized) returning * into prior;
  return jsonb_build_object('reportId',prior.id,'outcome','received');
end;
$fn$;

create function public.marketplace_list_shop_reports(p_status text default 'pending')
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare actor uuid:=auth.uid();
begin
  if actor is null or not coalesce(marketplace_private.is_verified_user(),false)
    or not exists(select 1 from marketplace_private.shop_report_moderators where user_id=actor) then
    raise exception 'Shop moderation permission required.' using errcode='42501';
  end if;
  if p_status is null or p_status not in ('pending','dismissed','upheld') then
    raise exception 'Invalid report status.' using errcode='23514';
  end if;
  return coalesce((select jsonb_agg(to_jsonb(q) order by case when p_status='pending' then q."createdAt" end asc, case when p_status<>'pending' then q."decidedAt" end desc,q.id) from (
    select r.id,r.shop_id "shopId",r.shop_name "shopName",r.reason,r.details,r.status,r.created_at "createdAt",
      d.decision,d.note,d.decided_at "decidedAt"
    from marketplace_private.shop_reports r left join marketplace_private.shop_report_decisions d on d.report_id=r.id
    where r.status=p_status and r.reporter_id<>actor and r.shop_owner_id<>actor
      and not exists(select 1 from public.shops s where s.id=r.shop_id and s.owner_id=actor)
    order by case when p_status='pending' then r.created_at end asc,
      case when p_status<>'pending' then d.decided_at end desc,r.id limit 50
  ) q),'[]'::jsonb);
end;
$fn$;

create function public.marketplace_decide_shop_report(p_report_id uuid,p_decision text,p_note text)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare actor uuid:=auth.uid(); target marketplace_private.shop_reports; prior marketplace_private.shop_report_decisions; note_text text:=regexp_replace(coalesce(p_note,''),'^[[:space:]]+|[[:space:]]+$','','g');
begin
  if actor is null or not coalesce(marketplace_private.is_verified_user(),false) then
    raise exception 'Shop moderation permission required.' using errcode='42501';
  end if;
  -- Hold the explicit grant while recording a decision; revocation waits for this transaction.
  perform 1 from marketplace_private.shop_report_moderators where user_id=actor for share;
  if not found then raise exception 'Shop moderation permission required.' using errcode='42501'; end if;
  if p_report_id is null or p_decision is null or p_decision not in ('dismissed','upheld') or char_length(note_text) not between 1 and 1000 then
    raise exception 'A decision and note are required.' using errcode='23514';
  end if;
  select * into target from marketplace_private.shop_reports where id=p_report_id for update;
  if not found or target.reporter_id=actor or target.shop_owner_id=actor
    or exists(select 1 from public.shops s where s.id=target.shop_id and s.owner_id=actor) then
    raise exception 'Report unavailable for moderation.' using errcode='42501';
  end if;
  if target.status<>'pending' then
    select * into prior from marketplace_private.shop_report_decisions where report_id=target.id;
    if found and prior.moderator_id=actor and prior.decision=p_decision and prior.note=note_text then
      return jsonb_build_object('reportId',target.id,'status',target.status);
    end if;
    raise exception 'Report already decided.' using errcode='23505';
  end if;
  insert into marketplace_private.shop_report_decisions(report_id,moderator_id,decision,note) values(target.id,actor,p_decision,note_text);
  update marketplace_private.shop_reports set status=p_decision where id=target.id;
  return jsonb_build_object('reportId',target.id,'status',p_decision);
end;
$fn$;
revoke all on function public.marketplace_submit_shop_report(uuid,uuid,text,text),public.marketplace_list_shop_reports(text),public.marketplace_decide_shop_report(uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_submit_shop_report(uuid,uuid,text,text),public.marketplace_list_shop_reports(text),public.marketplace_decide_shop_report(uuid,text,text) to authenticated;
notify pgrst,'reload schema';
commit;
