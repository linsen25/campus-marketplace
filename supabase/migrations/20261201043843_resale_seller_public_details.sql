begin;
create table public.resale_seller_profiles (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  about text not null default '',
  story text not null default '',
  constraint resale_seller_about_valid check (char_length(about) <= 240 and about !~ '[[:cntrl:]]'),
  constraint resale_seller_story_valid check (char_length(story) <= 2000 and translate(story, E'\n\r\t', '') !~ '[[:cntrl:]]')
);
alter table public.resale_seller_profiles enable row level security;
revoke all on table public.resale_seller_profiles from public, anon, authenticated, service_role;
grant select, insert, update on table public.resale_seller_profiles to authenticated;
create policy resale_seller_profiles_read_own on public.resale_seller_profiles for select to authenticated
  using (user_id = (select auth.uid()) and (select marketplace_private.is_verified_user()));
create policy resale_seller_profiles_insert_own on public.resale_seller_profiles for insert to authenticated
  with check (user_id = (select auth.uid()) and (select marketplace_private.is_verified_user()));
create policy resale_seller_profiles_update_own on public.resale_seller_profiles for update to authenticated
  using (user_id = (select auth.uid()) and (select marketplace_private.is_verified_user()))
  with check (user_id = (select auth.uid()) and (select marketplace_private.is_verified_user()));
-- Public storefront information only. The privileged helper is deliberately in
-- the existing unexposed schema. No email/address/private account data leaves it.
-- A visitor need not sign in to read a public seller page; no mutation authority.
create function marketplace_private.resale_seller_details(p_seller uuid)
returns jsonb language sql stable security definer set search_path = ''
as $function$
  select jsonb_build_object(
    'about', coalesce(s.about, ''),
    'story', coalesce(s.story, ''),
    'memberSince', p.created_at,
    'emailVerified', exists (select 1 from auth.users u where u.id = p.id and u.email_confirmed_at is not null),
    'uwoVerified', p.uwo_email_verified
  )
  from public.profiles p
  left join public.resale_seller_profiles s on s.user_id = p.id
  where p.id = p_seller and p.username is not null;
$function$;
revoke all on function marketplace_private.resale_seller_details(uuid) from public, anon, authenticated, service_role;
grant execute on function marketplace_private.resale_seller_details(uuid) to anon, authenticated;
-- SQL-standard parsed body binds the private helper by OID at definition time.
-- The public entry is SECURITY INVOKER, with no new private-schema USAGE grant.
create function public.marketplace_get_resale_seller_details(p_seller uuid)
returns jsonb language sql stable security invoker set search_path = ''
return marketplace_private.resale_seller_details(p_seller);
revoke all on function public.marketplace_get_resale_seller_details(uuid) from public, anon, authenticated, service_role;
grant execute on function public.marketplace_get_resale_seller_details(uuid) to anon, authenticated;
notify pgrst, 'reload schema';
commit;
