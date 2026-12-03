-- UU reviewer avatar projection, local candidate only. No deployment authorized.
-- All four public review subjects; missing/invalid path omits optional URL.
begin;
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
commit;
