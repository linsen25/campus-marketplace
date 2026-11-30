-- Read-only Billing deployment prerequisite check.
select n.nspname as schema_name, c.relname as relation_name, c.relkind,
       c.relrowsecurity as rls_enabled
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where (n.nspname,c.relname) in (
  ('marketplace_private','shop_memberships'),
  ('marketplace_private','shop_membership_terms'),
  ('marketplace_private','shop_membership_commands'),
  ('marketplace_private','shop_billing_customers'),
  ('marketplace_private','shop_billing_subscriptions'),
  ('marketplace_private','shop_billing_events')
)
order by 1,2;

select n.nspname || '.' || p.proname as function_name,
       pg_get_function_identity_arguments(p.oid) as arguments,
       p.prosecdef,
       coalesce(array_to_string(p.proconfig, ','),'') as config,
       coalesce(array_to_string(p.proacl, ','),'') as acl
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname in ('public','marketplace_private')
  and p.proname in ('shop_entitlements','is_shop_operator','marketplace_shop_membership',
                    'marketplace_shop_membership_command','marketplace_create_shop')
order by 1,2;
