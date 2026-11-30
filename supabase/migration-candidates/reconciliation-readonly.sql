-- Read-only remote schema inventory for migration reconciliation.
-- No DDL, DML, migration repair, or configuration changes.

select
  n.nspname as schema_name,
  c.relname as relation_name,
  c.relkind as relation_kind,
  c.relrowsecurity as rls_enabled,
  c.relforcerowsecurity as rls_forced,
  coalesce(array_to_string(c.relacl, ','), '') as acl
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname in ('public', 'marketplace_private')
  and c.relname in (
    'shops', 'listings', 'shop_inventory',
    'shop_billing_customers', 'shop_billing_subscriptions',
    'shop_billing_invoices', 'shop_billing_events',
    'shop_billing_checkout_commands', 'shop_billing_invoice_proofs',
    'shop_billing_payment_proofs', 'shop_membership_provider_terms',
    'shop_membership_one_month_provider_terms'
  )
order by 1, 2;

-- Exact body/config/ACL inventory for the locally-unrecorded Shop inventory
-- and archive migrations. This is catalog-only evidence for history repair.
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

select
  n.nspname as schema_name,
  p.proname as function_name,
  pg_get_function_identity_arguments(p.oid) as identity_arguments,
  p.prosecdef as security_definer,
  coalesce(array_to_string(p.proconfig, ','), '') as function_config,
  coalesce(array_to_string(p.proacl, ','), '') as acl,
  md5(pg_get_functiondef(p.oid)) as definition_hash
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'marketplace_shop_membership',
    'marketplace_shop_billing_checkout_command',
    'marketplace_shop_billing_event_command',
    'marketplace_shop_billing_sync_subscription',
    'marketplace_shop_billing_reconcile_invoice',
    'marketplace_shop_billing_apply_invoice_proof',
    'marketplace_shop_billing_apply_one_month_payment_proof',
    'marketplace_shop_billing_reconcile_one_month_payment',
    'marketplace_shop_billing_one_month_checkout_binding',
    'marketplace_shop_billing_claim_due_events',
    'marketplace_shop_billing_prepare_cancel',
    'marketplace_shop_billing_record_cancel_request'
  )
order by 1, 2, 3;

select
  schemaname,
  tablename,
  policyname,
  permissive,
  roles,
  cmd,
  qual,
  with_check
from pg_policies
where schemaname = 'marketplace_private'
  and tablename like 'shop_billing%'
order by 1, 2, 3;

select
  tgrelid::regclass::text as table_name,
  tgname as trigger_name,
  pg_get_triggerdef(oid) as trigger_definition
from pg_trigger
where not tgisinternal
  and tgrelid::regclass::text in (
    'marketplace_private.shop_billing_events',
    'marketplace_private.shop_billing_subscriptions',
    'marketplace_private.shop_membership_provider_terms',
    'marketplace_private.shop_billing_payment_proofs',
    'marketplace_private.shop_membership_one_month_provider_terms'
  )
order by 1, 2;
