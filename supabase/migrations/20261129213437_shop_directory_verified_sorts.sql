begin;

-- Directory sorts are public presentation only.  They reuse the established
-- review and completed-sale authority; no revenue, cost, or private order data
-- leaves this SECURITY DEFINER projection.
do $preflight$
begin
  if to_regclass('marketplace_private.reviews') is null
     or to_regprocedure('marketplace_private.completed_order_facts(uuid,timestamptz,timestamptz)') is null
     or to_regprocedure('marketplace_private.public_shop_eligibility(uuid)') is null
     or to_regprocedure('marketplace_private.public_shop_profile(public.shops)') is null then
    raise exception 'Shop directory sort prerequisites are missing.'
      using errcode = '55000';
  end if;
end;
$preflight$;

create or replace function marketplace_private.public_shop_query(
  p_query jsonb,
  p_keys text[]
) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  k text;
  v numeric;
begin
  if jsonb_typeof(p_query) is distinct from 'object'
     or (p_query-p_keys) <> '{}'::jsonb then
    raise exception 'Invalid public Shop query.' using errcode = '23514';
  end if;
  foreach k in array array['page','pageSize'] loop
    if p_query ? k then
      if jsonb_typeof(p_query->k) <> 'number' then
        raise exception 'Invalid pagination.' using errcode = '23514';
      end if;
      v := (p_query->>k)::numeric;
      if v <> trunc(v) or v < 1 or v > (case when k = 'page' then 1000 else 100 end) then
        raise exception 'Invalid pagination.' using errcode = '23514';
      end if;
    end if;
  end loop;
  foreach k in array array['search','username','id','sort','category'] loop
    if p_query ? k and (jsonb_typeof(p_query->k) <> 'string' or length(p_query->>k) > 200) then
      raise exception 'Invalid public Shop filter.' using errcode = '23514';
    end if;
  end loop;
  if p_query ? 'username' and (p_query->>'username') !~ '^[A-Za-z0-9_]{3,20}$' then
    raise exception 'Invalid username.' using errcode = '23514';
  end if;
  if p_query ? 'id' and (p_query->>'id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'Invalid listing.' using errcode = '23514';
  end if;
  if p_query ? 'sort' and p_query->>'sort' not in (
    'newest','price-low','price-high','highest-rated','best-selling'
  ) then
    raise exception 'Unsupported sort.' using errcode = '23514';
  end if;
  if p_query ? 'categories' then
    if jsonb_typeof(p_query->'categories') <> 'array' then
      raise exception 'Invalid categories.' using errcode = '23514';
    end if;
    if jsonb_array_length(p_query->'categories') > 10 or exists (
      select 1 from jsonb_array_elements(p_query->'categories') category
      where jsonb_typeof(category) <> 'string'
        or category #>> '{}' not in (
          'Fashion & Accessories','Tech & Electronics','Home & Dorm',
          'Beauty & Personal Care','Books & Stationery','Art, Crafts & Gifts',
          'Sports & Outdoors','Collectibles & Hobbies','Food & Treats','Other'
        )
    ) then
      raise exception 'Invalid categories.' using errcode = '23514';
    end if;
  end if;
  return jsonb_build_object('page',1,'pageSize',20,'sort','newest') || p_query;
end;
$$;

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
  window_end timestamptz := statement_timestamp() + interval '1 microsecond';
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

revoke all on function marketplace_private.public_shop_query(jsonb,text[])
  from public, anon, authenticated, service_role;
revoke all on function public.marketplace_public_shops(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.marketplace_public_shops(jsonb)
  to anon, authenticated;

notify pgrst, 'reload schema';
commit;
