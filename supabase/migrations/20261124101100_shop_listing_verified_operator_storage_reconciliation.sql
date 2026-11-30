-- Trial-first Shop owners are authenticated users whose server-side
-- entitlement is represented by is_shop_operator().  The creation/finalize
-- RPCs already enforce that predicate; reconcile the remaining owner and
-- Storage RLS paths without changing Resale's verified-user boundary.
begin;

do $bridge$
declare
  v_required text[] := array[
    'public.listings:listings_owner_insert',
    'public.listings:listings_owner_update',
    'public.listings:listings_owner_delete',
    'public.listing_images:images_owner_insert',
    'public.listing_images:images_owner_update',
    'public.listing_images:images_owner_delete',
    'storage.objects:listing_legacy_insert_guard',
    'storage.objects:marketplace_storage_insert',
    'storage.objects:marketplace_storage_owner_delete'
  ];
  v_seen text[];
  v_policy record;
  v_definition text;
begin
  if to_regprocedure('marketplace_private.is_verified_user()') is null
     or to_regprocedure('marketplace_private.is_shop_operator(uuid)') is null
     or to_regclass('public.listings') is null
     or to_regclass('public.listing_images') is null
     or to_regclass('storage.objects') is null then
    raise exception 'Verified Shop Listing prerequisites are not installed.'
      using errcode='55000';
  end if;

  select array_agg(n.nspname||'.'||c.relname||':'||p.polname order by n.nspname,c.relname,p.polname)
    into v_seen
    from pg_policy p
    join pg_class c on c.oid=p.polrelid
    join pg_namespace n on n.oid=c.relnamespace
    where n.nspname in ('public','storage')
      and n.nspname||'.'||c.relname||':'||p.polname = any(v_required);
  if cardinality(v_seen)<>cardinality(v_required)
     or exists(
       (select unnest(v_required)) except (select unnest(coalesce(v_seen,array[]::text[])))
     ) then
    raise exception 'Unexpected Shop Listing policy inventory; refusing reconciliation.'
      using errcode='55000';
  end if;

  for v_policy in
    select p.polname, pg_get_expr(p.polqual,p.polrelid) as using_expr,
      pg_get_expr(p.polwithcheck,p.polrelid) as check_expr
    from pg_policy p
    join pg_class c on c.oid=p.polrelid
    join pg_namespace n on n.oid=c.relnamespace
    where n.nspname in ('public','storage')
      and n.nspname||'.'||c.relname||':'||p.polname = any(v_required)
  loop
    v_definition:=coalesce(v_policy.using_expr,'')||coalesce(v_policy.check_expr,'');
    if v_policy.polname='listing_legacy_insert_guard' then
      if position('is_verified_user' in v_definition)=0
         or position('listing_channel' in v_definition)=0 then
        raise exception 'Unexpected verified Listing Storage guard definition: %', v_policy.polname
          using errcode='55000';
      end if;
    elsif position('is_western_user' in v_definition)=0 then
      raise exception 'Unexpected Shop Listing policy definition: %', v_policy.polname
        using errcode='55000';
    end if;
  end loop;
end;
$bridge$;

drop policy listings_owner_insert on public.listings;
create policy listings_owner_insert on public.listings for insert to authenticated
with check (
  seller_id=(select auth.uid()) and (
    (listing_channel='resale' and (select marketplace_private.is_verified_user()))
    or (listing_channel<>'resale' and (select marketplace_private.is_shop_operator(seller_id)))
  )
);

drop policy listings_owner_update on public.listings;
create policy listings_owner_update on public.listings for update to authenticated
using (
  seller_id=(select auth.uid()) and (
    (listing_channel='resale' and (select marketplace_private.is_verified_user()))
    or (listing_channel<>'resale' and (select marketplace_private.is_shop_operator(seller_id)))
  )
)
with check (
  seller_id=(select auth.uid()) and (
    (listing_channel='resale' and (select marketplace_private.is_verified_user()))
    or (listing_channel<>'resale' and (select marketplace_private.is_shop_operator(seller_id)))
  )
);

drop policy listings_owner_delete on public.listings;
create policy listings_owner_delete on public.listings for delete to authenticated
using (
  seller_id=(select auth.uid()) and (
    (listing_channel='resale' and (select marketplace_private.is_verified_user()))
    or (listing_channel<>'resale' and (select marketplace_private.is_shop_operator(seller_id)))
  )
);

drop policy images_owner_insert on public.listing_images;
create policy images_owner_insert on public.listing_images for insert to authenticated
with check (
  owner_id=(select auth.uid()) and not ready and exists(
    select 1 from public.listings l
    where l.id=listing_images.listing_id and l.seller_id=(select auth.uid())
      and (
        (l.listing_channel='resale' and (select marketplace_private.is_verified_user()))
        or (l.listing_channel<>'resale' and (select marketplace_private.is_shop_operator(l.seller_id)))
      )
  )
);

drop policy images_owner_update on public.listing_images;
create policy images_owner_update on public.listing_images for update to authenticated
using (
  owner_id=(select auth.uid()) and exists(
    select 1 from public.listings l
    where l.id=listing_images.listing_id and l.seller_id=(select auth.uid())
      and (
        (l.listing_channel='resale' and (select marketplace_private.is_verified_user()))
        or (l.listing_channel<>'resale' and (select marketplace_private.is_shop_operator(l.seller_id)))
      )
  )
)
with check (
  owner_id=(select auth.uid()) and exists(
    select 1 from public.listings l
    where l.id=listing_images.listing_id and l.seller_id=(select auth.uid())
      and (
        (l.listing_channel='resale' and (select marketplace_private.is_verified_user()))
        or (l.listing_channel<>'resale' and (select marketplace_private.is_shop_operator(l.seller_id)))
      )
  )
);

drop policy images_owner_delete on public.listing_images;
create policy images_owner_delete on public.listing_images for delete to authenticated
using (
  owner_id=(select auth.uid()) and exists(
    select 1 from public.listings l
    where l.id=listing_images.listing_id and l.seller_id=(select auth.uid())
      and (
        (l.listing_channel='resale' and (select marketplace_private.is_verified_user()))
        or (l.listing_channel<>'resale' and (select marketplace_private.is_shop_operator(l.seller_id)))
      )
  )
);

drop policy listing_legacy_insert_guard on storage.objects;
create policy listing_legacy_insert_guard on storage.objects for insert to anon,authenticated
with check (
  bucket_id<>'listing-images' or (
    (select marketplace_private.is_verified_user()) and exists(
      select 1 from public.listing_images i
      join public.listings l on l.id=i.listing_id
      where i.path=objects.name and i.storage_bucket=objects.bucket_id
        and i.owner_id=(select auth.uid()) and not i.ready
        and l.published_at is null and l.status='available'
        and (
          (l.listing_channel='resale')
          or (l.listing_channel<>'resale' and (select marketplace_private.is_shop_operator(l.seller_id)))
        )
    )
  )
);

drop policy marketplace_storage_insert on storage.objects;
create policy marketplace_storage_insert on storage.objects for insert to authenticated
with check (
  bucket_id=any(array['listing-images','listing-images-private']) and exists(
    select 1 from public.listing_images i
    join public.listings l on l.id=i.listing_id
    where i.path=objects.name and i.storage_bucket=objects.bucket_id
      and i.owner_id=(select auth.uid()) and not i.ready
      and l.published_at is null and l.status='available'
      and (
        (l.listing_channel='resale' and bucket_id='listing-images-private'
          and (select marketplace_private.is_verified_user()))
        or (l.listing_channel<>'resale' and bucket_id='listing-images'
          and (select marketplace_private.is_shop_operator(l.seller_id)))
      )
  )
);

drop policy marketplace_storage_owner_delete on storage.objects;
create policy marketplace_storage_owner_delete on storage.objects for delete to authenticated
using (
  bucket_id=any(array['listing-images','listing-images-private'])
  and (storage.foldername(name))[1]=(select auth.uid())::text
  and (
    (bucket_id='listing-images-private' and (select marketplace_private.is_verified_user()))
    or (bucket_id='listing-images' and (select marketplace_private.is_shop_operator((select auth.uid()))))
  )
  and not exists(select 1 from public.listing_images i where i.path=objects.name and i.storage_bucket=objects.bucket_id)
);

notify pgrst,'reload schema';
commit;
