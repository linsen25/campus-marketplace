-- Owner-managed Shop tags. This is forward-only: existing Shops receive an
-- empty set and existing owner policies remain the only write authority.
ALTER TABLE public.shops
  ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT '{}'::text[];

CREATE OR REPLACE FUNCTION marketplace_private.normalize_shop_tags(p_tags text[])
RETURNS text[]
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO ''
AS $function$
DECLARE
  v_tag text;
  v_result text[] := '{}'::text[];
  v_trim_chars constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
BEGIN
  IF p_tags IS NULL THEN
    RETURN NULL;
  END IF;

  FOREACH v_tag IN ARRAY p_tags LOOP
    IF v_tag IS NULL THEN
      RETURN NULL;
    END IF;
    -- Match the client normalizer for the explicit Unicode whitespace set:
    -- normalize every recognised separator to ASCII space, trim, then collapse.
    v_tag := btrim(
      translate(
        v_tag,
        v_trim_chars,
        repeat(' ', char_length(v_trim_chars))
      )
    );
    v_tag := regexp_replace(v_tag, ' +', ' ', 'g');
    v_result := array_append(v_result, v_tag);
  END LOOP;
  RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION marketplace_private.shop_tags_valid(p_tags text[])
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $function$
  SELECT p_tags IS NOT NULL
    AND cardinality(p_tags) <= 3
    AND p_tags = marketplace_private.normalize_shop_tags(p_tags)
    AND NOT EXISTS (
      SELECT 1
      FROM unnest(p_tags) AS tag
      WHERE char_length(tag) NOT BETWEEN 1 AND 20
    )
    AND cardinality(p_tags) = (
      SELECT count(DISTINCT lower(tag))
      FROM unnest(p_tags) AS tag
    );
$function$;

CREATE OR REPLACE FUNCTION marketplace_private.normalize_shop_tags_before_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
BEGIN
  NEW.tags := marketplace_private.normalize_shop_tags(NEW.tags);
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS shops_normalize_tags_before_write ON public.shops;
CREATE TRIGGER shops_normalize_tags_before_write
  BEFORE INSERT OR UPDATE OF tags ON public.shops
  FOR EACH ROW
  EXECUTE FUNCTION marketplace_private.normalize_shop_tags_before_write();

ALTER TABLE public.shops
  DROP CONSTRAINT IF EXISTS shops_tags_valid_check;
ALTER TABLE public.shops
  ADD CONSTRAINT shops_tags_valid_check
  CHECK (marketplace_private.shop_tags_valid(tags));

-- This is column-level only; the existing owner RLS UPDATE policy still gates
-- which Shop a caller can modify and WITH CHECK still protects ownership.
GRANT UPDATE (tags) ON TABLE public.shops TO authenticated;

-- Public Shop RPCs already decide whether a Shop is public. Extend only their
-- private projection; do not grant direct table or projection-function access.
CREATE OR REPLACE FUNCTION marketplace_private.public_shop_profile(p_shop public.shops)
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT jsonb_strip_nulls(jsonb_build_object(
    'id', p_shop.id,
    'sellerProfileId', p.id,
    'username', p.username,
    'shopName', p_shop.name,
    'category', p_shop.category,
    'description', p_shop.description,
    'about', p_shop.about,
    'tags', p_shop.tags,
    'memberSince', p_shop.created_at,
    'emailVerified', EXISTS (
      SELECT 1 FROM auth.users au
      WHERE au.id = p.id AND au.email_confirmed_at IS NOT NULL
    ),
    'badgeTier', marketplace_private.public_shop_eligibility(p.id)->>'badgeTier',
    'avatarUrl', CASE WHEN p.avatar_path IS NOT NULL
      THEN '/api/profile/avatar/' || p.id::text ELSE NULL END,
    'imageUrl', (
      SELECT '/api/listing-media/' || i.id::text
      FROM public.listings l
      JOIN public.listing_images i ON i.listing_id = l.id
      WHERE l.seller_id = p.id
        AND l.listing_channel = 'shop'
        AND l.published_at IS NOT NULL
        AND l.status = 'available'
        AND l.archived_at IS NULL
        AND i.ready
        AND i.owner_id = p.id
      ORDER BY l.created_at DESC, l.id, i.slot
      LIMIT 1
    )
  ))
  FROM public.profiles p
  WHERE p.id = p_shop.owner_id AND p.username IS NOT NULL;
$function$;

REVOKE ALL ON FUNCTION marketplace_private.normalize_shop_tags(text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION marketplace_private.shop_tags_valid(text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION marketplace_private.normalize_shop_tags_before_write() FROM PUBLIC, anon, authenticated;

-- These two invoker helpers operate only on caller-supplied text arrays.
-- Owner RLS remains the authority for table writes.
GRANT EXECUTE ON FUNCTION marketplace_private.normalize_shop_tags(text[]) TO authenticated;
GRANT EXECUTE ON FUNCTION marketplace_private.shop_tags_valid(text[]) TO authenticated;

NOTIFY pgrst, 'reload schema';
