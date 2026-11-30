begin;

-- PostgREST exposes only public schema RPCs. These invoker wrappers retain
-- the existing private authority and admit only the server service role.
create or replace function public.marketplace_uwo_verification_status(
  p_user_id uuid
) returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select marketplace_private.is_uwo_email_verified(p_user_id);
$$;

create or replace function public.marketplace_uwo_verification_begin(
  p_user_id uuid,
  p_uwo_email text,
  p_code_hash text,
  p_expires_at timestamptz
) returns boolean
language sql
volatile
security invoker
set search_path = ''
as $$
  select marketplace_private.begin_uwo_email_verification(
    p_user_id,
    p_uwo_email,
    p_code_hash,
    p_expires_at
  );
$$;

create or replace function public.marketplace_uwo_verification_complete(
  p_user_id uuid,
  p_code_hash text
) returns boolean
language sql
volatile
security invoker
set search_path = ''
as $$
  select marketplace_private.complete_uwo_email_verification(
    p_user_id,
    p_code_hash
  );
$$;

revoke all on function public.marketplace_uwo_verification_status(uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.marketplace_uwo_verification_begin(uuid, text, text, timestamptz)
  from public, anon, authenticated, service_role;
revoke all on function public.marketplace_uwo_verification_complete(uuid, text)
  from public, anon, authenticated, service_role;

grant execute on function public.marketplace_uwo_verification_status(uuid)
  to service_role;
grant execute on function public.marketplace_uwo_verification_begin(uuid, text, text, timestamptz)
  to service_role;
grant execute on function public.marketplace_uwo_verification_complete(uuid, text)
  to service_role;

notify pgrst, 'reload schema';
commit;
