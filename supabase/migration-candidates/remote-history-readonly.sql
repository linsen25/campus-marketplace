-- Read-only inspection of the remote migration ledger. No migration is run.
select *
from supabase_migrations.schema_migrations
order by version;
