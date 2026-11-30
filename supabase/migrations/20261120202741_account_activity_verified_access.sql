-- Account Activity is a baseline, owner-scoped capability.  Keep its existing
-- aggregation, private-ledger boundary, and function grants intact while
-- replacing the superseded Western-only gate with the verified-account gate.
begin;

do $$
begin
  if to_regprocedure('public.marketplace_account_activity(text)') is null then
    raise exception 'Reviewed account-activity function is absent.' using errcode='P0001';
  end if;
end;
$$;

create or replace function public.marketplace_account_activity(p_period text)
returns jsonb
language plpgsql stable security definer set search_path=''
as $$
declare actor uuid:=auth.uid(); points jsonb;
begin
  if actor is null or not coalesce(marketplace_private.is_verified_user(), false) then
    raise exception 'Verified account required.' using errcode='42501';
  end if;
  select jsonb_agg(jsonb_build_object(
    'timestamp',to_char(bucket_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'label',bucket_label,
    'views',views,
    'listings',listings,
    'sold',sold,
    'overall',views+listings+sold
  ) order by bucket_at) into points
  from (
    select b.bucket_at,b.bucket_label,
      count(e.id) filter(where e.kind='view') views,
      count(e.id) filter(where e.kind='listing_published') listings,
      count(e.id) filter(where e.kind='listing_sold') sold
    from marketplace_private.account_activity_buckets(p_period,statement_timestamp()) b
    left join marketplace_private.account_activity_events e
      on e.owner_id=actor and e.occurred_at>=b.bucket_at and e.occurred_at<b.bucket_end
    group by b.bucket_at,b.bucket_label
  ) grouped;
  return jsonb_build_object('period',p_period,'points',points);
end;
$$;

revoke all on function public.marketplace_account_activity(text)
  from public,anon,authenticated,service_role;
grant execute on function public.marketplace_account_activity(text) to authenticated;

commit;
