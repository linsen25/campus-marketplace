-- Read-only retrieval of the one remote migration whose source hash differs.
select statements[1] as sql
from supabase_migrations.schema_migrations
where version = '20261120201659';
