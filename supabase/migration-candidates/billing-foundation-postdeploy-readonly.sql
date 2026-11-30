-- Read-only post-deployment verification for Billing Foundation.
select n.nspname as schema_name, c.relname, c.relrowsecurity as rls_enabled,
       coalesce(array_to_string(c.relacl, ','),'') as acl
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='marketplace_private'
  and c.relname in ('shop_billing_customers','shop_billing_subscriptions',
                    'shop_billing_invoices','shop_billing_events','shop_billing_audit_log')
order by c.relname;

select n.nspname || '.' || p.proname as function_name,
       pg_get_function_identity_arguments(p.oid) as arguments,
       p.prosecdef,
       coalesce(array_to_string(p.proconfig, ','),'') as config,
       coalesce(array_to_string(p.proacl, ','),'') as acl
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where p.proname like 'marketplace_shop_billing%'
order by 1,2;
