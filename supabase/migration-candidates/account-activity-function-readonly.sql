-- Read-only check for the older local account-activity migration's second
-- function, which cannot be assumed equivalent from the later projection.
select n.nspname || '.' || p.proname as name,
       md5(p.prosrc) as body_md5,
       p.prosecdef,
       coalesce(array_to_string(p.proconfig, ','), '') as config,
       coalesce(array_to_string(p.proacl, ','), '') as acl
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('marketplace_account_activity','marketplace_record_listing_view')
order by 1;
