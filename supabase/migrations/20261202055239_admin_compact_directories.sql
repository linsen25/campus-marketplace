-- Compact administrative directories. All authority remains in the existing verified role gate.
create function public.marketplace_admin_directory(p_kind text,p_search text,p_limit integer,p_cursor_at timestamptz,p_cursor_id uuid)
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
  select n.*,case when (access->>'reports')::boolean then (select count(*) from marketplace_private.content_reports r where r.target_kind=n.report_kind and r.target_id=n.id and r.status='pending' and marketplace_private.admin_report_visible(r,auth.uid())) else null end "pendingReports" from numbered n
 )
 select jsonb_build_object('access',access,'kind',p_kind,'rows',coalesce(jsonb_agg(to_jsonb(d)-'rn'-'report_kind' order by rn) filter(where rn<=p_limit),'[]'::jsonb),'next',case when count(*)>p_limit then (select jsonb_build_object('at',"createdAt",'id',id) from numbered where rn=p_limit) else null end) into result from decorated d;
 return result;
end;$fn$;
create function public.marketplace_admin_report_target(p_report_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare access jsonb:=marketplace_private.admin_console_access(); r marketplace_private.content_reports; detail jsonb;
begin
 if not ((access->>'platform')::boolean and (access->>'reports')::boolean) then raise exception 'Administrator and report permission required.' using errcode='42501'; end if;
 select * into r from marketplace_private.content_reports x where x.id=p_report_id and x.target_kind in ('product','shop','seller') and marketplace_private.admin_report_visible(x,auth.uid());
 if not found then raise exception 'Report not accessible.' using errcode='42501'; end if;
 if r.target_kind='product' then
  select jsonb_build_object('id',l.id,'name',l.title,'description',l.description,'category',l.category,'channel',l.listing_channel,'status',case when l.archived_at is not null then 'archived' when l.published_at is null then 'draft' else l.status end,'priceCents',l.price_cents,'currency',l.currency) into detail from public.listings l where l.id=r.target_id;
 elsif r.target_kind='shop' then
  select jsonb_build_object('id',s.id,'name',s.name,'category',s.category,'description',s.description,'about',s.about) into detail from public.shops s where s.id=r.target_id;
 else
  select jsonb_build_object('id',p.id,'name',p.display_name,'username',p.username,'about',(select about from public.resale_seller_profiles s where s.user_id=p.id),'uwoVerified',p.uwo_email_verified) into detail from public.profiles p where p.id=r.target_id;
 end if;
 return jsonb_build_object('access',access,'reportId',r.id,'targetId',r.target_id,'targetKind',r.target_kind,'detail',detail);
end;$fn$;
revoke all on function public.marketplace_admin_directory(text,text,integer,timestamptz,uuid),public.marketplace_admin_report_target(uuid) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_admin_directory(text,text,integer,timestamptz,uuid),public.marketplace_admin_report_target(uuid) to authenticated;
notify pgrst,'reload schema';
