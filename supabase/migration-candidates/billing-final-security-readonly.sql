-- Read-only final Billing permission inventory.
select c.relname, c.relrowsecurity as rls_enabled,
       coalesce(array_to_string(c.relacl, ','),'') as acl
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='marketplace_private' and c.relname like 'shop_billing%'
order by c.relname;

select n.nspname || '.' || p.proname as function_name,
       pg_get_function_identity_arguments(p.oid) as arguments,
       p.prosecdef,
       coalesce(array_to_string(p.proconfig, ','),'') as config,
       coalesce(array_to_string(p.proacl, ','),'') as acl
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='public' and p.proname like 'marketplace_shop_billing%'
order by 1,2;
