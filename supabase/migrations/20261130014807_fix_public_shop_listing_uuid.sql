-- UU: correct the missing UUID segment introduced by 20261129213437.
-- Scope: one private immutable validator. No changes to ACLs, RLS, or data.
-- Refuse unexpected definitions; execute and validate atomically.
DO $uu_uuid$
DECLARE
  target regprocedure := to_regprocedure('marketplace_private.public_shop_query(jsonb,text[])');
  expected_old text := $uu_body$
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
$uu_body$;
  expected_new text := $uu_body$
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
  if p_query ? 'id' and (p_query->>'id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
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
$uu_body$;
  original pg_catalog.pg_proc%ROWTYPE;
  updated pg_catalog.pg_proc%ROWTYPE;
  definition text;
  corrected text;
  validated jsonb;
  invalid_query jsonb;
BEGIN
  IF target IS NULL THEN RAISE EXCEPTION 'UU BLOCKED: validator missing'; END IF;
  SELECT * INTO STRICT original FROM pg_catalog.pg_proc WHERE oid = target;
  IF original.prosrc NOT IN (expected_old, expected_new)
     OR original.prosecdef OR original.provolatile <> 'i'
     OR original.proowner <> 'postgres'::regrole
     OR original.proconfig IS DISTINCT FROM ARRAY['search_path=""']::text[]
     OR has_function_privilege('anon', target, 'EXECUTE')
     OR has_function_privilege('authenticated', target, 'EXECUTE')
     OR has_function_privilege('service_role', target, 'EXECUTE') THEN
    RAISE EXCEPTION 'UU BLOCKED: unexpected validator definition or permissions';
  END IF;
  IF original.prosrc = expected_old THEN
    definition := pg_catalog.pg_get_functiondef(target);
    IF (length(definition)-length(replace(definition, '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', ''))) <> length('^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN
      RAISE EXCEPTION 'UU BLOCKED: UUID anchor is not unique';
    END IF;
    corrected := replace(definition, '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');
    EXECUTE corrected;
  END IF;
  SELECT * INTO STRICT updated FROM pg_catalog.pg_proc WHERE oid = target;
  IF updated.prosrc IS DISTINCT FROM expected_new
     OR updated.proacl IS DISTINCT FROM original.proacl
     OR updated.proowner IS DISTINCT FROM original.proowner
     OR updated.prosecdef IS DISTINCT FROM original.prosecdef
     OR updated.proconfig IS DISTINCT FROM original.proconfig
     OR updated.provolatile IS DISTINCT FROM original.provolatile THEN
    RAISE EXCEPTION 'UU BLOCKED: post-change definition or privilege mismatch';
  END IF;
  validated := marketplace_private.public_shop_query(
    '{"id":"00000000-0000-4000-8000-000000000001"}'::jsonb, ARRAY['id']);
  IF validated->>'id' IS DISTINCT FROM '00000000-0000-4000-8000-000000000001' THEN
    RAISE EXCEPTION 'UU BLOCKED: valid UUID regression';
  END IF;
  FOREACH invalid_query IN ARRAY ARRAY[
    '{"id":"00000000-0000-4000-000000000001"}'::jsonb,
    '{"id":"not-a-uuid"}'::jsonb,
    '{"unexpected":true}'::jsonb,
    '{"page":0}'::jsonb,
    '{"sort":"unsupported"}'::jsonb
  ] LOOP
    BEGIN
      PERFORM marketplace_private.public_shop_query(invalid_query, ARRAY['id','page','sort']);
      RAISE EXCEPTION 'UU BLOCKED: invalid input accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
  END LOOP;
  validated := marketplace_private.public_shop_query(
    '{"sort":"highest-rated","categories":["Books & Stationery"]}'::jsonb,
    ARRAY['sort','categories']);
  IF validated->>'sort' IS DISTINCT FROM 'highest-rated' THEN
    RAISE EXCEPTION 'UU BLOCKED: verified sort regression';
  END IF;
  validated := marketplace_private.public_shop_query('{"sort":"best-selling"}'::jsonb, ARRAY['sort']);
  IF validated->>'sort' IS DISTINCT FROM 'best-selling' THEN
    RAISE EXCEPTION 'UU BLOCKED: best-selling sort regression';
  END IF;
END;
$uu_uuid$;
