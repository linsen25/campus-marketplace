begin;
create table public.resale_listing_preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  preferences jsonb not null,
  constraint resale_preferences_shape check ((
    jsonb_typeof(preferences) = 'object' and octet_length(preferences::text) <= 4096
    and preferences ?& array['preferredFulfillment','meetingArea','meetingLocation','meetingLocationDetail','estimatedDeliveryFee','preferredPaymentMode']
    and (preferences - array['preferredFulfillment','meetingArea','meetingLocation','meetingLocationDetail','estimatedDeliveryFee','preferredPaymentMode']) = '{}'::jsonb
    and jsonb_typeof(preferences->'preferredFulfillment') = 'string'
    and jsonb_typeof(preferences->'meetingArea') = 'string'
    and jsonb_typeof(preferences->'preferredPaymentMode') = 'string'
    and preferences->>'preferredFulfillment' in ('ON_CAMPUS','DELIVERY')
    and preferences->>'meetingArea' in ('ON_CAMPUS','OTHER')
    and preferences->>'preferredPaymentMode' in ('uu_pay','interac_etransfer','in_person')
    and (preferences->>'preferredFulfillment' <> 'DELIVERY' or preferences->>'preferredPaymentMode' <> 'in_person')
    and jsonb_typeof(preferences->'meetingLocationDetail') = 'string'
    and length(preferences->>'meetingLocationDetail') <= 100
    and jsonb_typeof(preferences->'estimatedDeliveryFee') = 'string'
    and case when preferences->>'estimatedDeliveryFee' ~ '^[0-9]{1,14}\.[0-9]{2}$'
      then (preferences->>'estimatedDeliveryFee')::numeric <= 90071992547409.91
      else false end
    and (preferences->>'preferredFulfillment' <> 'ON_CAMPUS' or preferences->>'estimatedDeliveryFee' = '0.00')
    and (preferences->>'preferredFulfillment' <> 'DELIVERY' or (preferences->'meetingLocation' = 'null'::jsonb and preferences->>'meetingLocationDetail' = ''))
    and (preferences->'meetingLocation' = 'null'::jsonb or (
      jsonb_typeof(preferences->'meetingLocation') = 'object'
      and preferences->'meetingLocation' ?& array['label','provider','placeId']
      and ((preferences->'meetingLocation') - array['label','provider','placeId']::text[]) = '{}'::jsonb
      and jsonb_typeof(preferences->'meetingLocation'->'label') = 'string'
      and jsonb_typeof(preferences->'meetingLocation'->'provider') = 'string'
      and jsonb_typeof(preferences->'meetingLocation'->'placeId') = 'string'
      and preferences->'meetingLocation'->>'provider' = 'google'
      and length(preferences->'meetingLocation'->>'placeId') between 6 and 256
      and preferences->'meetingLocation'->>'placeId' ~ '^[A-Za-z0-9_-]+$'
      and length(trim(preferences->'meetingLocation'->>'label')) between 1 and 120
      and preferences->'meetingLocation'->>'label' !~ '[[:cntrl:]]'
    ))
  ) is true)
);
alter table public.resale_listing_preferences enable row level security;
revoke all on public.resale_listing_preferences from public, anon, authenticated, service_role;
grant select, insert, update on public.resale_listing_preferences to authenticated;
create policy resale_preferences_select_own on public.resale_listing_preferences for select to authenticated using (user_id = (select auth.uid()));
create policy resale_preferences_insert_own on public.resale_listing_preferences for insert to authenticated with check (user_id = (select auth.uid()));
create policy resale_preferences_update_own on public.resale_listing_preferences for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
commit;
