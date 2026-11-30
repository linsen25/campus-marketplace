-- Read-only C4 contract inventory: marker column, constraint, index,
-- triggers, and public policies that prevent archived Shop listings appearing
-- or receiving new transactions.
select a.attname, a.atttypid::regtype::text as type_name, a.attnotnull
from pg_attribute a
where a.attrelid = 'public.listings'::regclass
  and a.attname = 'archived_at' and a.attnum > 0 and not a.attisdropped;

select conname, pg_get_constraintdef(oid) as definition
from pg_constraint
where conrelid = 'public.listings'::regclass
  and conname = 'listings_shop_archive_only';

select indexname, indexdef
from pg_indexes
where schemaname='public' and tablename='listings'
  and indexname='listings_shop_archived_owner';

select tgrelid::regclass::text as table_name, tgname, pg_get_triggerdef(oid) as definition
from pg_trigger
where not tgisinternal
  and tgname in ('listings_shop_archive_guard','order_requests_reject_archived_shop_listing','orders_reject_archived_shop_listing')
order by 1,2;

select tablename, policyname, cmd, qual
from pg_policies
where schemaname='public'
  and ((tablename='listings' and policyname='listings_public_read')
    or (tablename='listing_images' and policyname='images_public_read'))
order by tablename, policyname;
