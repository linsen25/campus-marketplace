
set statement_timeout='5s';
set lock_timeout='500ms';
set idle_in_transaction_session_timeout='5s';
set application_name='uu_content_report_rollback_regression';
select md5(pg_get_functiondef(to_regprocedure('public.marketplace_get_public_reviews(text,uuid,integer,timestamptz,uuid)'))) as before_hash \gset
begin isolation level repeatable read;
do $pre$
declare versions text[];
begin
 select array_agg(version::text order by version::text) into versions from supabase_migrations.schema_migrations;
 if versions is distinct from array['202609290001','202610030001','202610040001','202610050001','202610070001','202610070002','202610080001','202610090001','202610100001','202610100002','202610100003','202610110001','202610110002','202610110003','202610110004','202610120001','202610120002','202610120003','202610120004','202610120005','202610120006','202610120007','202610120008','202610120009','202610120010','202610130001','202610130002','202610130003','202610130004','202610130005','202610130006','202610130007','202610130008','202610130009','202610130010','202610130011','202610130012','202610130013','202610130014','202610130015','202610130016','202610130017','202610140001','202610140002','202610140003','202610150001','202610150002','202610150003','202610150004','202610150005','202610150006','202610150007','202610150008','202610150009','202610160001','202610160002','202610160003','202610160004','202610160005','202610160006','202610160007','202610160008','202610160009','202610180001','202610180002','202610190001','202610190002','202610190003','202610190004','202610190005','202610190006','202610190007','202610190008','202610200001','202610200002','202610210001','202610210002','202610210003','202610210004','20261022041410','20261022073253','20261022110000','20261022194401','20261022202042','20261023010212','20261023015435','20261023030000','20261023173802','20261023190043','20261023224905','20261024012808','20261024052628','202610260001','202610260002','202610260003','202610260004','202610260005','202610260006','202610260007','202610260008','202610260009','202610260010','202610260011','202611060001','202611070001','202611070002','202611070004','202611070005','202611070006','202611070007','202611070008','202611080009','202611090010','20261109083118','20261109190000','20261111001147','20261112054456','20261113044057','20261113044059','20261113044824','20261114224032','20261116010000','20261116020000','20261116030000','20261116102654','20261116114008','20261116213724','20261117160034','20261117161641','20261117164538','20261117175102','20261117212126','20261117223000','20261118024311','20261118083423','20261118091746','20261119001659','20261119053840','20261119110000','20261119120000','20261119143000','20261119144500','20261119150000','20261120100000','20261120202741','20261120205339','20261120210000','20261120211500','20261120214154','20261122013000','20261122013200','20261123100000','20261123120000','20261124100000','20261124101000','20261124101100','20261125232844','20261126044852','20261126085250','20261126093225','20261126100728','20261126110000','20261126204612','20261126205156','20261127010426','20261127045811','20261128075729','20261128110000','20261128233216','20261129081734','20261129103533','20261129104425','20261129111820','20261129112226','20261129201659','20261129211053','20261129213437','20261130013449','20261130014807','20261130022359','20261130023506','20261130042756','20261130095604','20261130215621','20261201043843']::text[] and versions is distinct from array['202609290001','202610030001','202610040001','202610050001','202610070001','202610070002','202610080001','202610090001','202610100001','202610100002','202610100003','202610110001','202610110002','202610110003','202610110004','202610120001','202610120002','202610120003','202610120004','202610120005','202610120006','202610120007','202610120008','202610120009','202610120010','202610130001','202610130002','202610130003','202610130004','202610130005','202610130006','202610130007','202610130008','202610130009','202610130010','202610130011','202610130012','202610130013','202610130014','202610130015','202610130016','202610130017','202610140001','202610140002','202610140003','202610150001','202610150002','202610150003','202610150004','202610150005','202610150006','202610150007','202610150008','202610150009','202610160001','202610160002','202610160003','202610160004','202610160005','202610160006','202610160007','202610160008','202610160009','202610180001','202610180002','202610190001','202610190002','202610190003','202610190004','202610190005','202610190006','202610190007','202610190008','202610200001','202610200002','202610210001','202610210002','202610210003','202610210004','20261022041410','20261022073253','20261022110000','20261022194401','20261022202042','20261023010212','20261023015435','20261023030000','20261023173802','20261023190043','20261023224905','20261024012808','20261024052628','202610260001','202610260002','202610260003','202610260004','202610260005','202610260006','202610260007','202610260008','202610260009','202610260010','202610260011','202611060001','202611070001','202611070002','202611070004','202611070005','202611070006','202611070007','202611070008','202611080009','202611090010','20261109083118','20261109190000','20261111001147','20261112054456','20261113044057','20261113044059','20261113044824','20261114224032','20261116010000','20261116020000','20261116030000','20261116102654','20261116114008','20261116213724','20261117160034','20261117161641','20261117164538','20261117175102','20261117212126','20261117223000','20261118024311','20261118083423','20261118091746','20261119001659','20261119053840','20261119110000','20261119120000','20261119143000','20261119144500','20261119150000','20261120100000','20261120202741','20261120205339','20261120210000','20261120211500','20261120214154','20261122013000','20261122013200','20261123100000','20261123120000','20261124100000','20261124101000','20261124101100','20261125232844','20261126044852','20261126085250','20261126093225','20261126100728','20261126110000','20261126204612','20261126205156','20261127010426','20261127045811','20261128075729','20261128110000','20261128233216','20261129081734','20261129103533','20261129104425','20261129111820','20261129112226','20261129201659','20261129211053','20261129213437','20261130013449','20261130014807','20261130022359','20261130023506','20261130042756','20261130095604','20261130215621','20261201043843','20261201232850']::text[] then raise exception 'Isolated migration history differs from audited baseline';end if;
 if exists(select 1 from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid() and backend_type='client backend' and (state='active' or state like 'idle in transaction%')) then raise exception 'Other active client transaction; no test DDL executed';end if;
 if to_regclass('marketplace_private.shop_reports') is not null or to_regclass('marketplace_private.content_reports') is not null or to_regclass('marketplace_private.admin_members') is not null then raise exception 'Report objects already exist; baseline differs';end if;
end;$pre$;
select 'PASS known isolated migration history and empty report schema';
select count(*)=185 as needs_avatar from supabase_migrations.schema_migrations \gset
\if :needs_avatar
-- UU reviewer avatar projection, local candidate only. No deployment authorized.
-- All four public review subjects; missing/invalid path omits optional URL.
do $guard$
begin
  if not exists (select 1 from information_schema.columns where table_schema='public' and table_name='profiles' and column_name='avatar_path' and data_type='text')
    or not has_column_privilege('anon','public.profiles','avatar_path','SELECT')
    or not has_column_privilege('authenticated','public.profiles','avatar_path','SELECT') then
    raise exception 'Avatar public projection baseline changed';
  end if;
  if not exists (select 1 from pg_proc p where p.oid=to_regprocedure('public.marketplace_get_public_reviews(text,uuid,integer,timestamptz,uuid)') and p.prosecdef
    and p.proowner='postgres'::regrole and p.proconfig=array['search_path=""']
    and p.prorettype='jsonb'::regtype
    and (select array_agg(a.grantee order by a.grantee) from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.privilege_type='EXECUTE') = (select array_agg(oid order by oid) from pg_roles where rolname in ('postgres','anon','authenticated'))
    and btrim(p.prosrc) in (btrim($oldbody$
declare v_limit integer:=greatest(1,least(coalesce(p_limit,10),50));
begin
  if p_subject_type not in ('resale_seller','shop','shop_product','resale_product') or p_subject_id is null then
    raise exception 'Invalid review subject.' using errcode='23514';
  end if;
  return coalesce((
    select jsonb_agg(row_payload order by reviewed_at desc,review_id desc)
    from (
      select r.reviewed_at,r.id review_id,jsonb_build_object(
        'reviewId',r.id,'subjectType',r.subject_type,'ratingUnits',r.rating_units,
        'comment',r.comment,'quickTags',r.quick_tags,'reviewedAt',r.reviewed_at,
        'reviewerName',coalesce(p.display_name,'UU member'),
        'reply',case when rr.id is null then null else jsonb_build_object('reply',rr.reply,'repliedAt',rr.replied_at) end
      ) row_payload
      from marketplace_private.reviews r
      join public.profiles p on p.id=r.buyer_id
      left join marketplace_private.review_replies rr on rr.review_id=r.id
      where r.moderation_status='visible'
        and ((p_subject_type='resale_seller' and r.subject_type='resale_seller' and r.seller_id=p_subject_id)
          or (p_subject_type='shop' and r.subject_type='shop' and r.shop_id=p_subject_id)
          or (p_subject_type in ('shop_product','resale_product') and r.subject_type=p_subject_type and r.listing_id=p_subject_id))
        and (p_before is null or (r.reviewed_at,r.id)<(p_before,coalesce(p_before_id,'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
      order by r.reviewed_at desc,r.id desc limit v_limit
    ) page
  ),'[]'::jsonb);
end;
$oldbody$),btrim($newbody$
declare v_limit integer:=greatest(1,least(coalesce(p_limit,10),50));
begin
  if p_subject_type not in ('resale_seller','shop','shop_product','resale_product') or p_subject_id is null then
    raise exception 'Invalid review subject.' using errcode='23514';
  end if;
  return coalesce((
    select jsonb_agg(row_payload order by reviewed_at desc,review_id desc)
    from (
      select r.reviewed_at,r.id review_id,jsonb_build_object(
        'reviewId',r.id,'subjectType',r.subject_type,'ratingUnits',r.rating_units,
        'comment',r.comment,'quickTags',r.quick_tags,'reviewedAt',r.reviewed_at,
        'reviewerName',coalesce(p.display_name,'UU member'),
        'reply',case when rr.id is null then null else jsonb_build_object('reply',rr.reply,'repliedAt',rr.replied_at) end
      ) || case when p.avatar_path ~ (
        '^' || p.id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]webp$'
      ) then jsonb_build_object('reviewerAvatarUrl',
        '/api/profile/avatar/' || p.id::text || '?v=' || substring(p.avatar_path from 38 for 36))
      else '{}'::jsonb end row_payload
      from marketplace_private.reviews r
      join public.profiles p on p.id=r.buyer_id
      left join marketplace_private.review_replies rr on rr.review_id=r.id
      where r.moderation_status='visible'
        and ((p_subject_type='resale_seller' and r.subject_type='resale_seller' and r.seller_id=p_subject_id)
          or (p_subject_type='shop' and r.subject_type='shop' and r.shop_id=p_subject_id)
          or (p_subject_type in ('shop_product','resale_product') and r.subject_type=p_subject_type and r.listing_id=p_subject_id))
        and (p_before is null or (r.reviewed_at,r.id)<(p_before,coalesce(p_before_id,'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
      order by r.reviewed_at desc,r.id desc limit v_limit
    ) page
  ),'[]'::jsonb);
end;
$newbody$))) then
    raise exception 'Public review RPC body or authority changed; re-audit';
  end if;
end;
$guard$;
create or replace function public.marketplace_get_public_reviews(
  p_subject_type text,p_subject_id uuid,p_limit integer default 10,
  p_before timestamptz default null,p_before_id uuid default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_limit integer:=greatest(1,least(coalesce(p_limit,10),50));
begin
  if p_subject_type not in ('resale_seller','shop','shop_product','resale_product') or p_subject_id is null then
    raise exception 'Invalid review subject.' using errcode='23514';
  end if;
  return coalesce((
    select jsonb_agg(row_payload order by reviewed_at desc,review_id desc)
    from (
      select r.reviewed_at,r.id review_id,jsonb_build_object(
        'reviewId',r.id,'subjectType',r.subject_type,'ratingUnits',r.rating_units,
        'comment',r.comment,'quickTags',r.quick_tags,'reviewedAt',r.reviewed_at,
        'reviewerName',coalesce(p.display_name,'UU member'),
        'reply',case when rr.id is null then null else jsonb_build_object('reply',rr.reply,'repliedAt',rr.replied_at) end
      ) || case when p.avatar_path ~ (
        '^' || p.id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]webp$'
      ) then jsonb_build_object('reviewerAvatarUrl',
        '/api/profile/avatar/' || p.id::text || '?v=' || substring(p.avatar_path from 38 for 36))
      else '{}'::jsonb end row_payload
      from marketplace_private.reviews r
      join public.profiles p on p.id=r.buyer_id
      left join marketplace_private.review_replies rr on rr.review_id=r.id
      where r.moderation_status='visible'
        and ((p_subject_type='resale_seller' and r.subject_type='resale_seller' and r.seller_id=p_subject_id)
          or (p_subject_type='shop' and r.subject_type='shop' and r.shop_id=p_subject_id)
          or (p_subject_type in ('shop_product','resale_product') and r.subject_type=p_subject_type and r.listing_id=p_subject_id))
        and (p_before is null or (r.reviewed_at,r.id)<(p_before,coalesce(p_before_id,'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
      order by r.reviewed_at desc,r.id desc limit v_limit
    ) page
  ),'[]'::jsonb);
end;
$$;
do $guard$
begin
  if not exists (select 1 from information_schema.columns where table_schema='public' and table_name='profiles' and column_name='avatar_path' and data_type='text')
    or not has_column_privilege('anon','public.profiles','avatar_path','SELECT')
    or not has_column_privilege('authenticated','public.profiles','avatar_path','SELECT') then
    raise exception 'Avatar public projection baseline changed';
  end if;
  if not exists (select 1 from pg_proc p where p.oid=to_regprocedure('public.marketplace_get_public_reviews(text,uuid,integer,timestamptz,uuid)') and p.prosecdef
    and p.proowner='postgres'::regrole and p.proconfig=array['search_path=""']
    and p.prorettype='jsonb'::regtype
    and (select array_agg(a.grantee order by a.grantee) from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.privilege_type='EXECUTE') = (select array_agg(oid order by oid) from pg_roles where rolname in ('postgres','anon','authenticated'))
    and btrim(p.prosrc) = btrim($newbody$
declare v_limit integer:=greatest(1,least(coalesce(p_limit,10),50));
begin
  if p_subject_type not in ('resale_seller','shop','shop_product','resale_product') or p_subject_id is null then
    raise exception 'Invalid review subject.' using errcode='23514';
  end if;
  return coalesce((
    select jsonb_agg(row_payload order by reviewed_at desc,review_id desc)
    from (
      select r.reviewed_at,r.id review_id,jsonb_build_object(
        'reviewId',r.id,'subjectType',r.subject_type,'ratingUnits',r.rating_units,
        'comment',r.comment,'quickTags',r.quick_tags,'reviewedAt',r.reviewed_at,
        'reviewerName',coalesce(p.display_name,'UU member'),
        'reply',case when rr.id is null then null else jsonb_build_object('reply',rr.reply,'repliedAt',rr.replied_at) end
      ) || case when p.avatar_path ~ (
        '^' || p.id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]webp$'
      ) then jsonb_build_object('reviewerAvatarUrl',
        '/api/profile/avatar/' || p.id::text || '?v=' || substring(p.avatar_path from 38 for 36))
      else '{}'::jsonb end row_payload
      from marketplace_private.reviews r
      join public.profiles p on p.id=r.buyer_id
      left join marketplace_private.review_replies rr on rr.review_id=r.id
      where r.moderation_status='visible'
        and ((p_subject_type='resale_seller' and r.subject_type='resale_seller' and r.seller_id=p_subject_id)
          or (p_subject_type='shop' and r.subject_type='shop' and r.shop_id=p_subject_id)
          or (p_subject_type in ('shop_product','resale_product') and r.subject_type=p_subject_type and r.listing_id=p_subject_id))
        and (p_before is null or (r.reviewed_at,r.id)<(p_before,coalesce(p_before_id,'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
      order by r.reviewed_at desc,r.id desc limit v_limit
    ) page
  ),'[]'::jsonb);
end;
$newbody$)) then
    raise exception 'Public review RPC body or authority changed; re-audit';
  end if;
end;
$guard$;
notify pgrst,'reload schema';

\endif
select 'PASS avatar baseline aligned inside rollback transaction';
do $$begin if (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.marketplace_get_public_reviews(text,uuid,integer,timestamptz,uuid)')) is distinct from '31fa801b94d2720459be3c6cea47a583' then raise exception 'Avatar body differs from remote';end if;end$$;
-- Shop reporting, independent of billing, reviews, conversations and orders.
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

-- Extend the pre-existing Shop Report authority into one content-report queue.
drop function public.marketplace_submit_shop_report(uuid,uuid,text,text);
drop function public.marketplace_list_shop_reports(text);
drop function public.marketplace_decide_shop_report(uuid,text,text);
alter table marketplace_private.shop_reports rename to content_reports;
alter table marketplace_private.shop_report_moderators rename to content_report_moderators;
alter table marketplace_private.shop_report_decisions rename to content_report_decisions;
alter table marketplace_private.content_reports rename column shop_id to target_id;
alter table marketplace_private.content_reports rename column shop_owner_id to target_owner_id;
alter table marketplace_private.content_reports rename column shop_name to target_name;
alter table marketplace_private.content_reports add column target_kind text not null default 'shop';
alter table marketplace_private.content_reports add column photo_id uuid;
alter table marketplace_private.content_reports add column related_owner_id uuid;
alter table marketplace_private.content_reports add column evidence jsonb not null default '{}'::jsonb;
alter table marketplace_private.content_reports drop constraint shop_reports_reason_check;
alter table marketplace_private.content_reports add constraint content_report_reason_check check ((target_kind='shop' and reason in ('logo','name','description','about','prohibited_products','fraud','misleading','harassment','other')) or
    (target_kind='seller' and reason in ('avatar','name','about','fraud','harassment','other')) or
    (target_kind='product' and reason in ('photo','title','description','misleading','prohibited_products','counterfeit','other')) or
    (target_kind='review' and reason in ('photo','comment','spam','harassment','privacy','other')));
alter table marketplace_private.content_reports add constraint content_report_photo_check check ((reason='photo')=(photo_id is not null));
drop index marketplace_private.shop_reports_one_pending;
create unique index content_reports_one_pending on marketplace_private.content_reports(reporter_id,target_kind,target_id) where status='pending';

create function public.marketplace_submit_content_report(p_target_kind text,p_target_id uuid,p_action_id uuid,p_reason text,p_details text,p_photo_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare
 actor uuid:=auth.uid(); prior marketplace_private.content_reports;
 normalized text:=regexp_replace(coalesce(p_details,''),'^[[:space:]]+|[[:space:]]+$','','g');
 owner_id uuid; related_id uuid; title_text text; snapshot jsonb; target_shop public.shops; target_listing public.listings; target_review marketplace_private.reviews; target_profile public.profiles;
begin
 if actor is null or not coalesce(marketplace_private.is_verified_user(),false) then raise exception 'Verified account required.' using errcode='42501'; end if;
 if p_target_id is null or p_action_id is null or p_target_kind is null or p_reason is null or not coalesce(((p_target_kind='shop' and p_reason in ('logo','name','description','about','prohibited_products','fraud','misleading','harassment','other')) or
    (p_target_kind='seller' and p_reason in ('avatar','name','about','fraud','harassment','other')) or
    (p_target_kind='product' and p_reason in ('photo','title','description','misleading','prohibited_products','counterfeit','other')) or
    (p_target_kind='review' and p_reason in ('photo','comment','spam','harassment','privacy','other'))),false)
   or char_length(normalized)>1000 or (p_reason='other' and normalized='') or ((p_reason='photo')<>(p_photo_id is not null)) then
   raise exception 'Invalid report fields.' using errcode='23514'; end if;
 -- All four kinds share the same quota and retry serialization.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('uu-shop-report:'||actor::text,0));
 select * into prior from marketplace_private.content_reports where reporter_id=actor and action_id=p_action_id;
 if found then
   if prior.target_kind<>p_target_kind or prior.target_id<>p_target_id or prior.reason<>p_reason or prior.details<>normalized or prior.photo_id is distinct from p_photo_id then raise exception 'Report command conflict.' using errcode='23505'; end if;
   return jsonb_build_object('reportId',prior.id,'outcome','received');
 end if;
 if p_target_kind='shop' then
   select * into target_shop from public.shops where id=p_target_id for share;
   if found and marketplace_private.public_shop_eligibility(target_shop.owner_id) is not null then
     owner_id:=target_shop.owner_id; title_text:=target_shop.name;
     snapshot:=jsonb_build_object('name',target_shop.name,'category',target_shop.category,'description',target_shop.description,'about',target_shop.about,'imageUrl',(select '/api/shop/logo-image/'||p.username from public.profiles p where p.id=target_shop.owner_id and p.username ~ '^[A-Za-z0-9_]{3,20}$'));
   end if;
 elsif p_target_kind='seller' then
   select * into target_profile from public.profiles where id=p_target_id and username is not null for share;
   if found then
     owner_id:=target_profile.id; title_text:=target_profile.display_name;
     snapshot:=jsonb_build_object('name',target_profile.display_name,'username',target_profile.username,'about',coalesce((select about from public.resale_seller_profiles where user_id=target_profile.id),''),'imageUrl',case when target_profile.avatar_path ~ ('^'||target_profile.id::text||'/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]webp$') then '/api/profile/avatar/'||target_profile.id::text||'?v='||substring(target_profile.avatar_path from 38 for 36) end);
   end if;
 elsif p_target_kind='product' then
   select * into target_listing from public.listings where id=p_target_id and published_at is not null and status='available' and archived_at is null for share;
   if found and (target_listing.listing_channel='resale' or (target_listing.listing_channel='shop' and marketplace_private.public_shop_eligibility(target_listing.seller_id) is not null)) then
     owner_id:=target_listing.seller_id; title_text:=target_listing.title;
     snapshot:=jsonb_build_object('title',target_listing.title,'description',target_listing.description,'priceCents',target_listing.price_cents,'currency',target_listing.currency,'condition',target_listing.condition,'channel',target_listing.listing_channel);
     if p_photo_id is not null then
       if not exists(select 1 from public.listing_images where id=p_photo_id and listing_id=p_target_id and ready) then raise exception 'Invalid report photo.' using errcode='23514'; end if;
       snapshot:=snapshot||jsonb_build_object('photoUrl','/api/listing-media/'||p_photo_id::text);
     end if;
   end if;
 elsif p_target_kind='review' then
   select * into target_review from marketplace_private.reviews where id=p_target_id and moderation_status='visible' for share;
   if found then
     owner_id:=target_review.buyer_id; related_id:=target_review.seller_id;
     select display_name into title_text from public.profiles where id=owner_id;
     title_text:=coalesce(title_text,'UU member');
     snapshot:=jsonb_build_object('reviewerName',title_text,'subjectType',target_review.subject_type,'ratingUnits',target_review.rating_units,'comment',target_review.comment,'quickTags',target_review.quick_tags,'reviewedAt',target_review.reviewed_at);
     if p_photo_id is not null then
       if not exists(select 1 from marketplace_private.review_photo_sets s join marketplace_private.review_photos p on p.order_id=s.order_id where p.id=p_photo_id and p_target_id in(s.service_review_id,s.product_review_id)) then raise exception 'Invalid report photo.' using errcode='23514'; end if;
       snapshot:=snapshot||jsonb_build_object('photoUrl','/api/reviews/photos/'||p_photo_id::text||'?reviewId='||p_target_id::text);
     end if;
   end if;
 end if;
 if owner_id is null or owner_id=actor or title_text is null then raise exception 'Another publicly available item is required.' using errcode='23514'; end if;
 select * into prior from marketplace_private.content_reports where reporter_id=actor and target_kind=p_target_kind and target_id=p_target_id and status='pending';
 if found then return jsonb_build_object('reportId',prior.id,'outcome','already_pending'); end if;
 if (select count(*) from marketplace_private.content_reports where reporter_id=actor and created_at>=clock_timestamp()-interval '24 hours')>=5 then raise exception 'Report limit reached.' using errcode='P0001'; end if;
 insert into marketplace_private.content_reports(target_kind,target_id,target_owner_id,target_name,related_owner_id,reporter_id,action_id,reason,details,photo_id,evidence)
 values(p_target_kind,p_target_id,owner_id,title_text,related_id,actor,p_action_id,p_reason,normalized,p_photo_id,snapshot) returning * into prior;
 return jsonb_build_object('reportId',prior.id,'outcome','received');
end;$fn$;

create function public.marketplace_list_content_reports(p_status text default 'pending')
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare actor uuid:=auth.uid();
begin
  if actor is null or not coalesce(marketplace_private.is_verified_user(),false)
    or not exists(select 1 from marketplace_private.content_report_moderators where user_id=actor) then
    raise exception 'Report moderation permission required.' using errcode='42501';
  end if;
  if p_status is null or p_status not in ('pending','dismissed','upheld') then
    raise exception 'Invalid report status.' using errcode='23514';
  end if;
  return coalesce((select jsonb_agg(to_jsonb(q) order by case when p_status='pending' then q."createdAt" end asc, case when p_status<>'pending' then q."decidedAt" end desc,q.id) from (
    select r.id,r.target_id "targetId",r.target_kind "targetKind",r.target_name "targetName",r.photo_id "photoId",r.evidence,r.reason,r.details,r.status,r.created_at "createdAt",
      d.decision,d.note,d.decided_at "decidedAt"
    from marketplace_private.content_reports r left join marketplace_private.content_report_decisions d on d.report_id=r.id
    where r.status=p_status and r.reporter_id<>actor and r.target_owner_id<>actor and r.related_owner_id is distinct from actor
      and not exists(select 1 from public.shops s where r.target_kind='shop' and s.id=r.target_id and s.owner_id=actor)
      and not exists(select 1 from public.listings l where r.target_kind='product' and l.id=r.target_id and l.seller_id=actor)
      and not exists(select 1 from marketplace_private.reviews v where r.target_kind='review' and v.id=r.target_id and actor in(v.buyer_id,v.seller_id))
    order by case when p_status='pending' then r.created_at end asc,
      case when p_status<>'pending' then d.decided_at end desc,r.id limit 50
  ) q),'[]'::jsonb);
end;
$fn$;

create function public.marketplace_decide_content_report(p_report_id uuid,p_decision text,p_note text)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare actor uuid:=auth.uid(); target marketplace_private.content_reports; prior marketplace_private.content_report_decisions; note_text text:=regexp_replace(coalesce(p_note,''),'^[[:space:]]+|[[:space:]]+$','','g');
begin
  if actor is null or not coalesce(marketplace_private.is_verified_user(),false) then
    raise exception 'Report moderation permission required.' using errcode='42501';
  end if;
  -- Hold the explicit grant while recording a decision; revocation waits for this transaction.
  perform 1 from marketplace_private.content_report_moderators where user_id=actor for share;
  if not found then raise exception 'Report moderation permission required.' using errcode='42501'; end if;
  if p_report_id is null or p_decision is null or p_decision not in ('dismissed','upheld') or char_length(note_text) not between 1 and 1000 then
    raise exception 'A decision and note are required.' using errcode='23514';
  end if;
  select * into target from marketplace_private.content_reports where id=p_report_id for update;
  if not found or target.reporter_id=actor or target.target_owner_id=actor or target.related_owner_id=actor
    or exists(select 1 from public.shops s where target.target_kind='shop' and s.id=target.target_id and s.owner_id=actor)
    or exists(select 1 from public.listings l where target.target_kind='product' and l.id=target.target_id and l.seller_id=actor)
    or exists(select 1 from marketplace_private.reviews v where target.target_kind='review' and v.id=target.target_id and actor in(v.buyer_id,v.seller_id)) then
    raise exception 'Report unavailable for moderation.' using errcode='42501';
  end if;
  if target.status<>'pending' then
    select * into prior from marketplace_private.content_report_decisions where report_id=target.id;
    if found and prior.moderator_id=actor and prior.decision=p_decision and prior.note=note_text then
      return jsonb_build_object('reportId',target.id,'status',target.status);
    end if;
    raise exception 'Report already decided.' using errcode='23505';
  end if;
  insert into marketplace_private.content_report_decisions(report_id,moderator_id,decision,note) values(target.id,actor,p_decision,note_text);
  update marketplace_private.content_reports set status=p_decision where id=target.id;
  return jsonb_build_object('reportId',target.id,'status',p_decision);
end;
$fn$;
revoke all on function public.marketplace_submit_content_report(text,uuid,uuid,text,text,uuid),public.marketplace_list_content_reports(text),public.marketplace_decide_content_report(uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_submit_content_report(text,uuid,uuid,text,text,uuid),public.marketplace_list_content_reports(text),public.marketplace_decide_content_report(uuid,text,text) to authenticated;
notify pgrst,'reload schema';

-- Admin Console foundation. Requires both content-report migrations.
create table marketplace_private.admin_members (
 user_id uuid primary key references auth.users(id) on delete cascade,
 role text not null check (role in ('administrator','auditor')),
 granted_at timestamptz not null default clock_timestamp()
);
alter table marketplace_private.admin_members enable row level security;
revoke all on marketplace_private.admin_members from public,anon,authenticated,service_role;

-- Existing independent report moderator grant is intentionally not implied by admin membership.
create function marketplace_private.admin_console_access()
returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare actor uuid:=auth.uid(); member_role text; can_reports boolean;
begin
 if actor is null or not coalesce(marketplace_private.is_verified_user(),false) then
  raise exception 'Admin access required.' using errcode='42501';
 end if;
 select m.role into member_role from marketplace_private.admin_members m where m.user_id=actor;
 select exists(select 1 from marketplace_private.content_report_moderators m where m.user_id=actor) into can_reports;
 if member_role is null and not can_reports then raise exception 'Admin access required.' using errcode='42501'; end if;
 return jsonb_build_object('viewerId',actor,'role',coalesce(member_role,'report_moderator'),
  'reports',can_reports,'audit',coalesce(member_role in ('administrator','auditor'),false),
  'platform',coalesce(member_role='administrator',false));
end;$fn$;
revoke all on function marketplace_private.admin_console_access() from public,anon,authenticated,service_role;

-- Keep the exact existing report conflict predicates for every privileged read.
create function marketplace_private.admin_report_visible(r marketplace_private.content_reports, actor uuid)
returns boolean language sql stable set search_path='' as $fn$
 select actor is not null and r.reporter_id<>actor and r.target_owner_id<>actor and r.related_owner_id is distinct from actor
 and not exists(select 1 from public.shops s where r.target_kind='shop' and s.id=r.target_id and s.owner_id=actor)
 and not exists(select 1 from public.listings l where r.target_kind='product' and l.id=r.target_id and l.seller_id=actor)
 and not exists(select 1 from marketplace_private.reviews v where r.target_kind='review' and v.id=r.target_id and actor in(v.buyer_id,v.seller_id));
$fn$;
revoke all on function marketplace_private.admin_report_visible(marketplace_private.content_reports,uuid) from public,anon,authenticated,service_role;

create function public.marketplace_admin_overview()
returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare access jsonb:=marketplace_private.admin_console_access(); counts jsonb:=null; platform jsonb:=null;
begin
 if (access->>'reports')::boolean then
  select jsonb_build_object('pending',count(*) filter(where status='pending'),'upheld',count(*) filter(where status='upheld'),
   'dismissed',count(*) filter(where status='dismissed')) into counts
  from marketplace_private.content_reports r where marketplace_private.admin_report_visible(r,auth.uid());
 end if;
 if (access->>'platform')::boolean then
  select jsonb_build_object('profiles',(select count(*) from public.profiles),
    'shops',(select count(*) from public.shops),
    'availableListings',(select count(*) from public.listings where published_at is not null and status='available' and archived_at is null),
    'visibleReviews',(select count(*) from marketplace_private.reviews where moderation_status='visible')) into platform;
 end if;
 return jsonb_build_object('access',access,'reports',counts,'platform',platform);
end;$fn$;

create function public.marketplace_admin_reports(p_status text,p_kind text,p_limit integer,p_cursor_at timestamptz,p_cursor_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare access jsonb:=marketplace_private.admin_console_access(); result jsonb;
begin
 if not (access->>'reports')::boolean then raise exception 'Report moderation permission required.' using errcode='42501'; end if;
 if p_status is null or p_status not in ('pending','upheld','dismissed') or p_kind is null or p_kind not in ('all','shop','seller','product','review') or p_limit is null or p_limit not between 1 and 50 or (p_cursor_at is null)<>(p_cursor_id is null) or (p_cursor_at is not null and not isfinite(p_cursor_at)) then raise exception 'Invalid report page.' using errcode='23514'; end if;
 with candidates as (
  select r.id,r.target_id "targetId",r.target_kind "targetKind",r.target_name "targetName",r.photo_id "photoId",r.evidence,r.reason,r.details,r.status,r.created_at "createdAt",d.decision,d.note,d.decided_at "decidedAt",case when p_status='pending' then r.created_at else d.decided_at end as cursor_at
  from marketplace_private.content_reports r left join marketplace_private.content_report_decisions d on d.report_id=r.id
  where r.status=p_status and (p_kind='all' or r.target_kind=p_kind) and marketplace_private.admin_report_visible(r,auth.uid())
  and (p_cursor_at is null or (p_status='pending' and (r.created_at,r.id)>(p_cursor_at,p_cursor_id)) or (p_status<>'pending' and (d.decided_at,r.id)<(p_cursor_at,p_cursor_id)))
  order by case when p_status='pending' then r.created_at end asc,case when p_status<>'pending' then d.decided_at end desc,case when p_status='pending' then r.id end asc,r.id desc limit p_limit+1
 ), numbered as (
  select c.*,row_number() over(order by case when p_status='pending' then cursor_at end asc,case when p_status<>'pending' then cursor_at end desc,case when p_status='pending' then id end asc,id desc) as rn from candidates c
 )
 select jsonb_build_object('access',access,'rows',coalesce(jsonb_agg(to_jsonb(n)-'rn'-'cursor_at' order by rn) filter(where rn<=p_limit),'[]'::jsonb),
  'next',case when count(*)>p_limit then (select jsonb_build_object('at',cursor_at,'id',id) from numbered where rn=p_limit) else null end) into result from numbered n;
 return result;
end;$fn$;

-- Read the authoritative immutable decision record rather than duplicating it.
create function public.marketplace_admin_report_audit(p_limit integer,p_cursor_at timestamptz,p_cursor_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare access jsonb:=marketplace_private.admin_console_access(); result jsonb;
begin
 if not (access->>'audit')::boolean then raise exception 'Audit permission required.' using errcode='42501'; end if;
 if p_limit is null or p_limit not between 1 and 50 or (p_cursor_at is null)<>(p_cursor_id is null) or (p_cursor_at is not null and not isfinite(p_cursor_at)) then raise exception 'Invalid audit page.' using errcode='23514'; end if;
 with candidates as (
  select d.report_id as id,r.target_kind "targetKind",r.target_name "targetName",d.moderator_id "moderatorId",d.decision,d.note,d.decided_at "decidedAt"
  from marketplace_private.content_report_decisions d join marketplace_private.content_reports r on r.id=d.report_id
  where marketplace_private.admin_report_visible(r,auth.uid()) and (p_cursor_at is null or (d.decided_at,d.report_id)<(p_cursor_at,p_cursor_id))
  order by d.decided_at desc,d.report_id desc limit p_limit+1
 ), numbered as (select c.*,row_number() over(order by "decidedAt" desc,id desc) rn from candidates c)
 select jsonb_build_object('access',access,'rows',coalesce(jsonb_agg(to_jsonb(n)-'rn' order by rn) filter(where rn<=p_limit),'[]'::jsonb),
  'next',case when count(*)>p_limit then (select jsonb_build_object('at',"decidedAt",'id',id) from numbered where rn=p_limit) else null end) into result from numbered n;
 return result;
end;$fn$;
revoke all on function public.marketplace_admin_overview(),public.marketplace_admin_reports(text,text,integer,timestamptz,uuid),public.marketplace_admin_report_audit(integer,timestamptz,uuid) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_admin_overview(),public.marketplace_admin_reports(text,text,integer,timestamptz,uuid),public.marketplace_admin_report_audit(integer,timestamptz,uuid) to authenticated;
notify pgrst,'reload schema';

-- Reversible review moderation; depends on admin_console_foundation.
create table marketplace_private.admin_review_actions (
 action_id uuid primary key,
 review_id uuid not null references marketplace_private.reviews(id) on delete restrict,
 actor_id uuid not null,
 previous_status text not null check (previous_status in ('visible','hidden')),
 next_status text not null check (next_status in ('visible','hidden')),
 note text not null check (char_length(btrim(note)) between 1 and 1000),
 created_at timestamptz not null default clock_timestamp(),
 check (previous_status<>next_status)
);
create index admin_review_actions_recent on marketplace_private.admin_review_actions(created_at desc,action_id desc);
alter table marketplace_private.admin_review_actions enable row level security;
revoke all on marketplace_private.admin_review_actions from public,anon,authenticated,service_role;

create function public.marketplace_admin_reviews(p_status text,p_kind text,p_limit integer,p_cursor_at timestamptz,p_cursor_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare access jsonb:=marketplace_private.admin_console_access(); result jsonb;
begin
 if not (access->>'platform')::boolean then raise exception 'Administrator required.' using errcode='42501'; end if;
 if p_status is null or p_status not in ('all','visible','hidden','removed') or p_kind is null or p_kind not in ('all','resale_seller','shop','shop_product','resale_product') or p_limit is null or p_limit not between 1 and 50 or (p_cursor_at is null)<>(p_cursor_id is null) or (p_cursor_at is not null and not isfinite(p_cursor_at)) then raise exception 'Invalid review page.' using errcode='23514'; end if;
 with candidates as (
 select r.id,r.subject_type "subjectType",r.moderation_status status,r.reviewed_at "reviewedAt",r.rating_units "ratingUnits",r.comment,r.quick_tags "quickTags",coalesce(b.username,b.display_name,'UU member') "reviewerName",coalesce(s.username,s.display_name,'UU member') "sellerName",case when r.listing_id is not null then l.title when r.shop_id is not null then sh.name else coalesce(s.username,s.display_name,'UU member') end "targetName",
 (select coalesce(jsonb_agg(p.id order by p.slot),'[]'::jsonb) from marketplace_private.review_photo_sets ps join marketplace_private.review_photos p on p.order_id=ps.order_id where r.id in(ps.service_review_id,ps.product_review_id)) "photoIds"
 from marketplace_private.reviews r join public.profiles b on b.id=r.buyer_id join public.profiles s on s.id=r.seller_id left join public.listings l on l.id=r.listing_id left join public.shops sh on sh.id=r.shop_id
 where auth.uid() not in(r.buyer_id,r.seller_id) and (p_status='all' or r.moderation_status=p_status) and (p_kind='all' or r.subject_type=p_kind) and (p_cursor_at is null or (r.reviewed_at,r.id)<(p_cursor_at,p_cursor_id))
 order by r.reviewed_at desc,r.id desc limit p_limit+1
 ), numbered as (select c.*,row_number() over(order by "reviewedAt" desc,id desc) rn from candidates c)
 select jsonb_build_object('access',access,'rows',coalesce(jsonb_agg(to_jsonb(n)-'rn' order by rn) filter(where rn<=p_limit),'[]'::jsonb),'next',case when count(*)>p_limit then (select jsonb_build_object('at',"reviewedAt",'id',id) from numbered where rn=p_limit) else null end) into result from numbered n;
 return result;
end;$fn$;

create function public.marketplace_admin_set_review_status(p_review_id uuid,p_action_id uuid,p_expected text,p_next text,p_note text)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare actor uuid:=auth.uid(); r marketplace_private.reviews; prior marketplace_private.admin_review_actions; reason text:=btrim(p_note);
begin
 if actor is null or not coalesce(marketplace_private.is_verified_user(),false) then raise exception 'Administrator required.' using errcode='42501'; end if;
 perform 1 from marketplace_private.admin_members m where m.user_id=actor and m.role='administrator' for share;
 if not found then raise exception 'Administrator required.' using errcode='42501'; end if;
 if p_review_id is null or p_action_id is null or p_expected is null or p_next is null or p_expected not in ('visible','hidden') or p_next not in ('visible','hidden') or p_expected=p_next or reason is null or char_length(reason) not between 1 and 1000 then raise exception 'Invalid review action.' using errcode='23514'; end if;
 select * into r from marketplace_private.reviews where id=p_review_id for update;
 if not found or actor in(r.buyer_id,r.seller_id) then raise exception 'Review not accessible.' using errcode='42501'; end if;
 select * into prior from marketplace_private.admin_review_actions where action_id=p_action_id;
 if found then
  if prior.review_id<>p_review_id or prior.actor_id<>actor or prior.previous_status<>p_expected or prior.next_status<>p_next or prior.note<>reason then raise exception 'Review action conflict.' using errcode='23505'; end if;
  return jsonb_build_object('reviewId',p_review_id,'actionId',p_action_id,'status',prior.next_status);
 end if;
 if r.moderation_status<>p_expected then raise exception 'Review status changed.' using errcode='23505'; end if;
 insert into marketplace_private.admin_review_actions(action_id,review_id,actor_id,previous_status,next_status,note) values(p_action_id,p_review_id,actor,p_expected,p_next,reason);
 update marketplace_private.reviews set moderation_status=p_next where id=p_review_id;
 return jsonb_build_object('reviewId',p_review_id,'actionId',p_action_id,'status',p_next);
end;$fn$;

create function public.marketplace_admin_review_audit(p_limit integer,p_cursor_at timestamptz,p_cursor_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare access jsonb:=marketplace_private.admin_console_access(); result jsonb;
begin
 if not (access->>'audit')::boolean then raise exception 'Audit permission required.' using errcode='42501'; end if;
 if p_limit is null or p_limit not between 1 and 50 or (p_cursor_at is null)<>(p_cursor_id is null) or (p_cursor_at is not null and not isfinite(p_cursor_at)) then raise exception 'Invalid audit page.' using errcode='23514'; end if;
 with candidates as (select a.action_id id,a.review_id "reviewId",a.actor_id "actorId",a.previous_status "previousStatus",a.next_status "nextStatus",a.note,a.created_at "createdAt" from marketplace_private.admin_review_actions a join marketplace_private.reviews r on r.id=a.review_id where auth.uid() not in(r.buyer_id,r.seller_id) and (p_cursor_at is null or (a.created_at,a.action_id)<(p_cursor_at,p_cursor_id)) order by a.created_at desc,a.action_id desc limit p_limit+1),
 numbered as (select c.*,row_number() over(order by "createdAt" desc,id desc) rn from candidates c)
 select jsonb_build_object('access',access,'rows',coalesce(jsonb_agg(to_jsonb(n)-'rn' order by rn) filter(where rn<=p_limit),'[]'::jsonb),'next',case when count(*)>p_limit then (select jsonb_build_object('at',"createdAt",'id',id) from numbered where rn=p_limit) else null end) into result from numbered n;
 return result;
end;$fn$;

-- Original attached photos are retained, even if the review is hidden. A report moderator may only access the exact reported photo of a conflict-free report.
create function public.marketplace_admin_review_photo_path(p_review_id uuid,p_photo_id uuid,p_report_id uuid default null)
returns text language plpgsql stable security definer set search_path='' as $fn$
declare access jsonb:=marketplace_private.admin_console_access(); actor uuid:=auth.uid(); result text;
begin
 if p_report_id is null then
  if not (access->>'platform')::boolean then raise exception 'Administrator required.' using errcode='42501';end if;
 else
  if not (access->>'reports')::boolean or not exists(select 1 from marketplace_private.content_reports r where r.id=p_report_id and r.target_kind='review' and r.target_id=p_review_id and r.photo_id=p_photo_id and marketplace_private.admin_report_visible(r,actor)) then raise exception 'Report photo not accessible.' using errcode='42501';end if;
 end if;
 select p.object_path into result from marketplace_private.reviews r join marketplace_private.review_photo_sets s on r.id in(s.service_review_id,s.product_review_id) join marketplace_private.review_photos p on p.order_id=s.order_id where r.id=p_review_id and p.id=p_photo_id and actor not in(r.buyer_id,r.seller_id);
 return result;
end;$fn$;
revoke all on function public.marketplace_admin_reviews(text,text,integer,timestamptz,uuid),public.marketplace_admin_set_review_status(uuid,uuid,text,text,text),public.marketplace_admin_review_audit(integer,timestamptz,uuid),public.marketplace_admin_review_photo_path(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_admin_reviews(text,text,integer,timestamptz,uuid),public.marketplace_admin_set_review_status(uuid,uuid,text,text,text),public.marketplace_admin_review_audit(integer,timestamptz,uuid),public.marketplace_admin_review_photo_path(uuid,uuid,uuid) to authenticated;
notify pgrst,'reload schema';

-- Rollback-only regression on actual isolated review rows. No production writes.
do $acl$ declare f text; r text; begin
 if not (select relrowsecurity from pg_class where oid='marketplace_private.admin_review_actions'::regclass) then raise exception 'Review audit RLS missing';end if;
 foreach r in array array['anon','authenticated','service_role'] loop
  if has_table_privilege(r,'marketplace_private.admin_review_actions','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then raise exception 'Unexpected direct audit access';end if;
 end loop;
 foreach f in array array['public.marketplace_admin_reviews(text,text,integer,timestamptz,uuid)','public.marketplace_admin_set_review_status(uuid,uuid,text,text,text)','public.marketplace_admin_review_audit(integer,timestamptz,uuid)','public.marketplace_admin_review_photo_path(uuid,uuid,uuid)'] loop
  if not has_function_privilege('authenticated',f,'execute') or has_function_privilege('anon',f,'execute') or has_function_privilege('service_role',f,'execute') or not exists(select 1 from pg_proc where oid=to_regprocedure(f) and prosecdef and proconfig=array['search_path=""']::text[]) then raise exception 'Review authority ACL mismatch';end if;
 end loop;
end;$acl$;
-- Focused admin statistics and report-bound review detail. No data changes.
do $guard$
begin
 if (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.marketplace_admin_overview()')) is distinct from 'b6b4074549ed40567dd30df911788347'
 or (select md5(prosrc) from pg_proc where oid=to_regprocedure('marketplace_private.admin_console_access()')) is distinct from '77c9bed59955a0081b6eb165f5a5c5a1'
 or (select md5(prosrc) from pg_proc where oid=to_regprocedure('marketplace_private.admin_report_visible(marketplace_private.content_reports,uuid)')) is distinct from '615306a3116a5b49f6a249b3de09d866' then
  raise exception 'Admin authority changed since audit; migration stopped.';
 end if;
end;$guard$;
create or replace function public.marketplace_admin_overview()
returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare access jsonb:=marketplace_private.admin_console_access(); counts jsonb:=null; platform jsonb:=null;
begin
 if (access->>'reports')::boolean then
  select jsonb_build_object('pending',count(*) filter(where status='pending'),'upheld',count(*) filter(where status='upheld'),
   'dismissed',count(*) filter(where status='dismissed')) into counts
  from marketplace_private.content_reports r where marketplace_private.admin_report_visible(r,auth.uid());
 end if;
 if (access->>'platform')::boolean then
  select jsonb_build_object('profiles',(select count(*) from public.profiles),
    'shops',(select count(*) from public.shops),
    'availableListings',(select count(*) from public.listings where published_at is not null and status='available' and archived_at is null),
    'visibleReviews',(select count(*) from marketplace_private.reviews where moderation_status='visible'),
    'totalListings',(select count(*) from public.listings),
    'listingFavorites',(select count(*) from public.listing_favorites),
    'shopFavorites',(select count(*) from public.shop_favorites),
    'totalReviews',(select count(*) from marketplace_private.reviews),
    'writtenComments',(select count(*) from marketplace_private.reviews where moderation_status='visible' and nullif(btrim(comment),'') is not null),
    'reviewReplies',(select count(*) from marketplace_private.review_replies q join marketplace_private.reviews r on r.id=q.review_id where r.moderation_status='visible')) into platform;
 end if;
 return jsonb_build_object('access',access,'reports',counts,'platform',platform);
end;$fn$;
create function public.marketplace_admin_reported_review(p_report_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare access jsonb:=marketplace_private.admin_console_access(); actor uuid:=auth.uid(); target uuid; result jsonb;
begin
 if not ((access->>'platform')::boolean and (access->>'reports')::boolean) then raise exception 'Administrator and report permission required.' using errcode='42501'; end if;
 select r.target_id into target from marketplace_private.content_reports r where r.id=p_report_id and r.target_kind='review' and marketplace_private.admin_report_visible(r,actor);
 if not found then raise exception 'Report not accessible.' using errcode='42501'; end if;
 select to_jsonb(q) into result from (
 select r.id,r.subject_type "subjectType",r.moderation_status status,r.reviewed_at "reviewedAt",r.rating_units "ratingUnits",r.comment,r.quick_tags "quickTags",coalesce(b.username,b.display_name,'UU member') "reviewerName",coalesce(s.username,s.display_name,'UU member') "sellerName",case when r.listing_id is not null then l.title when r.shop_id is not null then sh.name else coalesce(s.username,s.display_name,'UU member') end "targetName",
 (select coalesce(jsonb_agg(p.id order by p.slot),'[]'::jsonb) from marketplace_private.review_photo_sets ps join marketplace_private.review_photos p on p.order_id=ps.order_id where r.id in(ps.service_review_id,ps.product_review_id)) "photoIds"
 from marketplace_private.reviews r join public.profiles b on b.id=r.buyer_id join public.profiles s on s.id=r.seller_id left join public.listings l on l.id=r.listing_id left join public.shops sh on sh.id=r.shop_id
 where r.id=target and actor not in(r.buyer_id,r.seller_id)
 ) q;
 if result is null then raise exception 'Review not accessible.' using errcode='42501'; end if;
 return jsonb_build_object('access',access,'reportId',p_report_id,'rows',jsonb_build_array(result),'next',null);
end;$fn$;
revoke all on function public.marketplace_admin_reported_review(uuid) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_admin_reported_review(uuid) to authenticated;
notify pgrst,'reload schema';
create temp table uu_review_test on commit drop as
select r.id review_id,r.buyer_id,r.seller_id,r.subject_type,r.rating_units,r.comment,r.quick_tags,case when r.subject_type='resale_seller' then r.seller_id when r.subject_type='shop' then r.shop_id else r.listing_id end subject_id,p.id photo_id,p.object_path,a.id actor,gen_random_uuid() hide_cmd,gen_random_uuid() restore_cmd
from marketplace_private.reviews r join marketplace_private.review_photo_sets s on r.id in(s.service_review_id,s.product_review_id) join marketplace_private.review_photos p on p.order_id=s.order_id
join lateral(select u.id from auth.users u where u.email_confirmed_at is not null and u.id not in(r.buyer_id,r.seller_id) order by u.id limit 1)a on true
where r.moderation_status='visible' order by r.id,p.slot limit 1;
do $$begin if not exists(select 1 from uu_review_test) then raise exception 'No actual eligible review/photo/unrelated actor sample';end if;end$$;
grant select on uu_review_test to authenticated;
create temp table uu_review_report on commit drop as select null::uuid report_id;
grant select,update on uu_review_report to authenticated;
set local role authenticated;
do $report$ declare t record; got jsonb;begin select * into t from uu_review_test;perform set_config('request.jwt.claim.sub',t.seller_id::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',t.seller_id,'role','authenticated')::text,true);got:=public.marketplace_submit_content_report('review',t.review_id,gen_random_uuid(),'photo','',t.photo_id);update uu_review_report set report_id=(got->>'reportId')::uuid;end;$report$;
reset role;

create temp table uu_focus_totals on commit drop as select jsonb_build_object('totalListings',(select count(*) from public.listings),'listingFavorites',(select count(*) from public.listing_favorites),'shopFavorites',(select count(*) from public.shop_favorites),'totalReviews',(select count(*) from marketplace_private.reviews),'writtenComments',(select count(*) from marketplace_private.reviews where moderation_status='visible' and nullif(btrim(comment),'') is not null),'reviewReplies',(select count(*) from marketplace_private.review_replies q join marketplace_private.reviews r on r.id=q.review_id where r.moderation_status='visible')) expected;
grant select on uu_focus_totals to authenticated;
set local role authenticated;
do $ordinary$ declare t record; rid uuid; begin select * into t from uu_review_test;select report_id into rid from uu_review_report;perform set_config('request.jwt.claim.sub',t.actor::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',t.actor,'role','authenticated')::text,true);begin perform public.marketplace_admin_overview();raise exception 'Ordinary user accessed totals';exception when insufficient_privilege then null;end;begin perform public.marketplace_admin_reported_review(rid);raise exception 'Ordinary user accessed report review';exception when insufficient_privilege then null;end;end;$ordinary$;
reset role;
insert into marketplace_private.admin_members(user_id,role) select actor,'administrator' from uu_review_test;
set local role authenticated;
do $admin$ declare t record; rid uuid; v jsonb; expected jsonb; begin select * into t from uu_review_test;select report_id into rid from uu_review_report;select x.expected into expected from uu_focus_totals x;v:=public.marketplace_admin_overview()->'platform';if not v @> expected then raise exception 'Actual aggregate totals mismatch';end if;begin perform public.marketplace_admin_reported_review(rid);raise exception 'Administrator without report grant accessed report';exception when insufficient_privilege then null;end;end;$admin$;
reset role;
insert into marketplace_private.content_report_moderators(user_id) select actor from uu_review_test;
set local role authenticated;
do $both$ declare t record; rid uuid; v jsonb;begin select * into t from uu_review_test;select report_id into rid from uu_review_report;v:=public.marketplace_admin_reported_review(rid);if v->>'reportId' is distinct from rid::text or jsonb_array_length(v->'rows')<>1 or v->'rows'->0->>'id' is distinct from t.review_id::text or v->'rows'->0->>'status' is distinct from 'visible' then raise exception 'Report-bound review mismatch';end if;begin perform public.marketplace_admin_reported_review(gen_random_uuid());raise exception 'Unknown report allowed';exception when insufficient_privilege then null;end;end;$both$;
reset role;
delete from marketplace_private.admin_members where user_id in(select actor from uu_review_test);
set local role authenticated;
do $moderator$ declare rid uuid;begin select report_id into rid from uu_review_report;if public.marketplace_admin_overview()->'platform' is distinct from 'null'::jsonb then raise exception 'Moderator received platform totals';end if;begin perform public.marketplace_admin_reported_review(rid);raise exception 'Moderator received unrestricted review';exception when insufficient_privilege then null;end;end;$moderator$;
reset role;
do $$begin if has_function_privilege('anon','public.marketplace_admin_reported_review(uuid)','execute') or has_function_privilege('service_role','public.marketplace_admin_reported_review(uuid)','execute') or not has_function_privilege('authenticated','public.marketplace_admin_reported_review(uuid)','execute') then raise exception 'New RPC ACL invalid';end if;end$$;
select 'PASS actual admin totals, report-bound review detail, role separation and ACL';
rollback;
select to_regprocedure('public.marketplace_admin_reported_review(uuid)') is null and to_regclass('marketplace_private.admin_review_actions') is null and to_regclass('marketplace_private.content_reports') is null and md5(pg_get_functiondef(to_regprocedure('public.marketplace_get_public_reviews(text,uuid,integer,timestamptz,uuid)'))) = :'before_hash' as rollback_ok \gset
\if :rollback_ok
select 'PASS rollback verified';
\else
select 1/0;
\endif
