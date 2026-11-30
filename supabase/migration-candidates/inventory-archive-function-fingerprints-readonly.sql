-- Read-only semantic fingerprint check for C2/C3/C4 history reconciliation.
select n.nspname || '.' || p.proname as name,
       md5(p.prosrc) as body_md5,
       p.prosecdef,
       coalesce(array_to_string(p.proconfig, ','), '') as config,
       coalesce(array_to_string(p.proacl, ','), '') as acl
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where (n.nspname, p.proname) in (
  ('marketplace_private', 'guard_shop_inventory_adjustment_subject'),
  ('marketplace_private', 'guard_shop_inventory_subject'),
  ('marketplace_private', 'guard_shop_listing_archive'),
  ('marketplace_private', 'initialize_shop_inventory'),
  ('marketplace_private', 'protect_conversation_identity'),
  ('marketplace_private', 'protect_shop_inventory_adjustment'),
  ('marketplace_private', 'public_shop_product'),
  ('marketplace_private', 'public_shop_profile'),
  ('marketplace_private', 'reject_archived_shop_transaction'),
  ('public', 'marketplace_archive_shop_listing'),
  ('public', 'marketplace_create_shop_listing'),
  ('public', 'marketplace_favorite_shop_products'),
  ('public', 'marketplace_find_or_create_conversation'),
  ('public', 'marketplace_public_shop_image'),
  ('public', 'marketplace_public_shop_products'),
  ('public', 'marketplace_shop_inventory')
)
order by 1;
