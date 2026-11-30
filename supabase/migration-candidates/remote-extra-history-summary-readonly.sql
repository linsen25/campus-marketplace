-- Read-only summary of the 13 remote-only migration records.
select version, name, cardinality(statements) as statement_count,
       md5(array_to_string(statements, E'\n-- statement boundary --\n')) as statements_md5
from supabase_migrations.schema_migrations
where version in (
  '20261120054243','20261120054308','20261120062504',
  '20261120201654','20261120201657','20261120201659','20261120201702',
  '20261120201710','20261120201712','20261120201715','20261120203835',
  '20261120205339','20261120214423'
)
order by version;
