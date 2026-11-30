-- Read-only normalized hashes. PostgreSQL stores the original SQL statements
-- in the ledger; normalize CRLF and terminal whitespace for source comparison.
select version, name,
       md5(btrim(replace(statements[1], E'\r\n', E'\n'))) as normalized_statement_md5
from supabase_migrations.schema_migrations
where version in (
  '20261120054243','20261120054308','20261120062504',
  '20261120201654','20261120201657','20261120201659','20261120201702',
  '20261120201710','20261120201712','20261120201715','20261120203835',
  '20261120214423'
)
order by version;
