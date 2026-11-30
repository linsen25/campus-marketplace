begin;

-- `completed_order_facts` accepts an inclusive maximum range of exactly
-- 366 days. Keep the directory's rolling sales window at that bound.
create or replace function public.marketplace_public_shops(
  p_query jsonb default '{}'::jsonb
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  q jsonb;
  rows jsonb;
  size integer;
  page integer;
  delay integer;
  window_start timestamptz := statement_timestamp() - interval '366 days';
  window_end timestamptz := statement_timestamp();
begin
  q := marketplace_private.public_shop_query(
    p_query,
    array['page','pageSize','categories','search','sort']
  );
  size := (q->>'pageSize')::integer;
  page := (q->>'page')::integer;

  select
    coalesce(jsonb_agg(x.data order by x.position), '[]'::jsonb),
    coalesce(min(x.delay), 30000)
  into rows, delay
  from (
    select ranked.data, ranked.delay, ranked.position
    from (
      select
        marketplace_private.public_shop_profile(s) data,
        (eligibility.value->>'refreshAfterMs')::integer delay,
        row_number() over (
          order by
            case when q->>'sort' = 'highest-rated' and review_summary.review_count > 0
              then review_summary.average_rating_units else -1 end desc,
            case when q->>'sort' = 'highest-rated' then review_summary.review_count else 0 end desc,
            case when q->>'sort' = 'best-selling' then sale_summary.completed_sales else 0 end desc,
            case when q->>'sort' = 'best-selling' and review_summary.review_count > 0
              then review_summary.average_rating_units else -1 end desc,
            s.created_at desc,
            s.id
        ) position
      from public.shops s
      join public.profiles p on p.id = s.owner_id
      cross join lateral (
        select marketplace_private.public_shop_eligibility(s.owner_id) value
      ) eligibility
      left join lateral (
        select
          count(*)::integer review_count,
          avg(review.rating_units)::numeric average_rating_units
        from marketplace_private.reviews review
        where review.moderation_status = 'visible'
          and review.subject_type = 'shop'
          and review.shop_id = s.id
      ) review_summary on true
      left join lateral (
        select count(*)::integer completed_sales
        from marketplace_private.completed_order_facts(
          s.owner_id,
          window_start,
          window_end
        ) fact
        where fact.listing_channel = 'shop'
          and fact.sale_eligible
      ) sale_summary on true
      where eligibility.value is not null
        and p.username is not null
        and (
          not (q ? 'categories')
          or jsonb_array_length(q->'categories') = 0
          or (q->'categories') ? case s.category
            when 'Clothing & Accessories' then 'Fashion & Accessories'
            when 'Electronics' then 'Tech & Electronics'
            when 'Collectibles' then 'Collectibles & Hobbies'
            when 'Home & Living' then 'Home & Dorm'
            else s.category
          end
        )
        and (
          not (q ? 'search')
          or position(lower(q->>'search') in lower(s.name || ' ' || s.description)) > 0
        )
    ) ranked
    order by ranked.position
    offset (page - 1) * size
    limit size + 1
  ) x;

  return jsonb_build_object(
    'page', page,
    'hasNextPage', jsonb_array_length(rows) > size,
    'refreshAfterMs', delay
  ) || jsonb_build_object(
    'shops', (
      select coalesce(jsonb_agg(value order by ordinality), '[]'::jsonb)
      from jsonb_array_elements(rows) with ordinality page_rows(value, ordinality)
      where ordinality <= size
    )
  );
end;
$$;

revoke all on function public.marketplace_public_shops(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.marketplace_public_shops(jsonb)
  to anon, authenticated;

notify pgrst, 'reload schema';
commit;
