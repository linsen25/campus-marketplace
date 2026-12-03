-- Administrator-only aggregate dashboard; no changes to Marketplace records.
begin;
do $fence$
begin
 if md5(replace(pg_get_functiondef('marketplace_private.admin_console_access()'::regprocedure),chr(13),'')) is distinct from '3d2c4581244e216f3e36e63376d9700a'
 or md5(replace(pg_get_functiondef('marketplace_private.admin_report_visible(marketplace_private.content_reports,uuid)'::regprocedure),chr(13),'')) is distinct from 'c1c732db739a5ca153110b9380d6fe73'
 or md5(replace(pg_get_functiondef('marketplace_private.shop_entitlements(uuid,timestamptz)'::regprocedure),chr(13),'')) is distinct from 'f627efff17b1fd442a6525e74952964f' then
  raise exception 'Admin metrics dependency changed; review required';
 end if;
end;$fence$;
create function public.marketplace_admin_overview_metrics() returns jsonb
language plpgsql stable security definer set search_path='' as $fn$
declare a jsonb:=marketplace_private.admin_console_access(); t timestamptz:=now(); today date:=(t at time zone 'America/Toronto')::date; start_at timestamptz:=((today-29)::timestamp at time zone 'America/Toronto'); users_json jsonb; membership_json jsonb; growth_json jsonb; moderation_json jsonb:=null;
begin
 if not (a->>'platform')::boolean or not exists(select 1 from marketplace_private.admin_operator_identities i join auth.users u on u.id=i.auth_id where u.id=auth.uid() and u.role='uu_admin_operator') then raise exception 'Administrator permission required.' using errcode='42501'; end if;
 select jsonb_build_object('newUsers',count(*) filter(where p.created_at>=start_at and p.created_at<=t), 'signedIn24h',count(*) filter(where u.last_sign_in_at>=t-interval '24 hours' and u.last_sign_in_at<=t),'verifiedUsers',count(*) filter(where u.email_confirmed_at is not null)) into users_json from public.profiles p join auth.users u on u.id=p.id;
 with shops as materialized (select marketplace_private.shop_entitlements(s.owner_id,t) e from public.shops s),
 subscriptions as (select b.owner_id,bool_or(not b.cancel_at_period_end) renewing from marketplace_private.shop_billing_subscriptions b join public.profiles p on p.id=b.owner_id where b.status='active' and b.ended_at is null and b.current_period_start<=t and b.current_period_end>t group by b.owner_id)
 select jsonb_build_object('trial',count(*) filter(where e->>'status'='trial'),'active',count(*) filter(where e->>'status'='active'),'grace',count(*) filter(where e->>'status'='grace'),'inactive',count(*) filter(where coalesce(e->>'status','') not in ('trial','active','grace')),
 'autoRenew',(select count(*) from subscriptions where renewing),'cancelAtEnd',(select count(*) from subscriptions where not renewing),
 'renewedUsers',(select count(distinct b.owner_id) from marketplace_private.shop_billing_invoice_proofs b join public.profiles p on p.id=b.owner_id where b.billing_reason='subscription_cycle' and b.amount_paid_cents>0 and b.verified_at>=start_at and b.verified_at<=t)) into membership_json from shops;
 with days as (select today-i d from generate_series(0,29) i),
 users_by_day as (select (created_at at time zone 'America/Toronto')::date d,count(*) n from public.profiles where created_at>=start_at and created_at<=t group by 1),
 listings_by_day as (select (created_at at time zone 'America/Toronto')::date d,count(*) n from public.listings where created_at>=start_at and created_at<=t group by 1),
 shops_by_day as (select (created_at at time zone 'America/Toronto')::date d,count(*) n from public.shops where created_at>=start_at and created_at<=t group by 1)
 select jsonb_agg(jsonb_build_object('date',to_char(d.d,'YYYY-MM-DD'),'users',coalesce(u.n,0),'listings',coalesce(l.n,0),'shops',coalesce(s.n,0)) order by d.d) into growth_json from days d left join users_by_day u using(d) left join listings_by_day l using(d) left join shops_by_day s using(d);
 if (a->>'reports')::boolean then
  with days as (select today-i d from generate_series(0,29) i),
  cases as materialized (select r.id,r.created_at from marketplace_private.content_reports r where marketplace_private.admin_report_visible(r,auth.uid())),
  submissions as (select (created_at at time zone 'America/Toronto')::date d,count(*) n from cases where created_at>=start_at and created_at<=t group by 1),
  decisions as (select (v.decided_at at time zone 'America/Toronto')::date d,count(*) filter(where v.decision='upheld') upheld,count(*) filter(where v.decision='dismissed') dismissed from marketplace_private.content_report_decisions v join cases c on c.id=v.report_id where v.decided_at>=start_at and v.decided_at<=t group by 1)
  select jsonb_agg(jsonb_build_object('date',to_char(d.d,'YYYY-MM-DD'),'submitted',coalesce(s.n,0),'upheld',coalesce(v.upheld,0),'dismissed',coalesce(v.dismissed,0)) order by d.d) into moderation_json from days d left join submissions s using(d) left join decisions v using(d);
 end if;
 return jsonb_build_object('access',a,'asOf',t,'users',users_json,'membership',membership_json,'growth',growth_json,'moderation',moderation_json);
end;$fn$;
revoke all on function public.marketplace_admin_overview_metrics() from public,anon,authenticated,service_role,uu_admin_operator;
grant execute on function public.marketplace_admin_overview_metrics() to uu_admin_operator;
notify pgrst,'reload schema';
commit;
