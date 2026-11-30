-- Read-only Billing table prerequisite inventory.
select n.nspname as schema_name, c.relname as relation_name, c.relkind,
       c.relrowsecurity as rls_enabled,
       coalesce(array_to_string(c.relacl, ','),'') as acl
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
