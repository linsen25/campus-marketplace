-- UU Shop: optional 400-character About field, owner edit, public projection,
-- and atomic About persistence in first Shop provisioning.
-- Stage as a NEW migration after verifying the current remote definitions.
-- No direct SQL Editor execution recommended.

ALTER TABLE public.shops
  ADD COLUMN IF NOT EXISTS about text;

ALTER TABLE public.shops
  DROP CONSTRAINT IF EXISTS shops_about_length_check;
ALTER TABLE public.shops
  ADD CONSTRAINT shops_about_length_check
  CHECK (
    about IS NULL
    OR marketplace_private.shop_profile_text_length(about) BETWEEN 1 AND 400
  );

GRANT UPDATE (about) ON TABLE public.shops TO authenticated;

-- Preserve the current remote function's return shape and idempotency behavior.
-- When About is absent/NULL, keep the original three-field digest unchanged.
CREATE OR REPLACE FUNCTION public.marketplace_provision_initial_paid_shop(
  p_input jsonb,
  p_action_id uuid
)
RETURNS TABLE (
  id uuid,
  owner_id uuid,
  name text,
  category text,
  description text,
  created_at timestamptz,
  updated_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_name text;
  v_category text;
  v_description text;
  v_about text;
  v_digest text;
  v_command marketplace_private.shop_initial_provisioning_commands;
  v_shop public.shops;
  v_trim_chars constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
BEGIN
  IF v_actor IS NULL OR p_action_id IS NULL
     OR NOT coalesce(marketplace_private.is_verified_user(), false) THEN
    RAISE EXCEPTION 'Verified paid Shop owner required.' USING errcode = '42501';
  END IF;

  IF jsonb_typeof(p_input) IS DISTINCT FROM 'object'
     OR NOT (p_input ?& ARRAY['name', 'category', 'description'])
     OR EXISTS (
       SELECT 1 FROM jsonb_object_keys(p_input) k
       WHERE k NOT IN ('name', 'category', 'description', 'about')
     )
     OR jsonb_typeof(p_input->'name') IS DISTINCT FROM 'string'
     OR jsonb_typeof(p_input->'category') IS DISTINCT FROM 'string'
     OR jsonb_typeof(p_input->'description') IS DISTINCT FROM 'string'
     OR (
       p_input ? 'about'
       AND jsonb_typeof(p_input->'about') NOT IN ('string', 'null')
     ) THEN
    RAISE EXCEPTION 'Provide valid Shop profile fields.' USING errcode = '23514';
  END IF;

  v_name := btrim(p_input->>'name', v_trim_chars);
  v_category := p_input->>'category';
  v_description := btrim(p_input->>'description', v_trim_chars);
  v_about := nullif(btrim(coalesce(p_input->>'about', ''), v_trim_chars), '');

  IF marketplace_private.shop_profile_text_length(v_name) NOT BETWEEN 1 AND 40
     OR marketplace_private.shop_profile_text_length(v_description) NOT BETWEEN 0 AND 200
     OR (v_about IS NOT NULL AND marketplace_private.shop_profile_text_length(v_about) > 400)
     OR v_category NOT IN ('Clothing & Accessories', 'Electronics', 'Collectibles', 'Home & Living') THEN
    RAISE EXCEPTION 'Check the Shop profile fields.' USING errcode = '23514';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('initial_paid_shop:' || v_actor::text, 0));

  v_digest := encode(
    extensions.digest(
      (
        CASE WHEN v_about IS NULL THEN
          jsonb_build_object('name', v_name, 'category', v_category, 'description', v_description)
        ELSE
          jsonb_build_object('name', v_name, 'category', v_category, 'description', v_description, 'about', v_about)
        END
      )::text,
      'sha256'
    ),
    'hex'
  );

  SELECT c.* INTO v_command
  FROM marketplace_private.shop_initial_provisioning_commands c
  WHERE c.owner_id = v_actor AND c.action_id = p_action_id
  FOR UPDATE;

  IF found THEN
    IF v_command.input_digest <> v_digest OR v_command.shop_id IS NULL THEN
      RAISE EXCEPTION 'Conflicting Shop provisioning retry.' USING errcode = '23505';
    END IF;
    SELECT s.* INTO v_shop FROM public.shops s WHERE s.id = v_command.shop_id;
    RETURN QUERY SELECT v_shop.id, v_shop.owner_id, v_shop.name, v_shop.category,
                        v_shop.description, v_shop.created_at, v_shop.updated_at;
    RETURN;
  END IF;

  SELECT s.* INTO v_shop FROM public.shops s WHERE s.owner_id = v_actor FOR UPDATE;
  IF found THEN
    RETURN QUERY SELECT v_shop.id, v_shop.owner_id, v_shop.name, v_shop.category,
                        v_shop.description, v_shop.created_at, v_shop.updated_at;
    RETURN;
  END IF;

  IF NOT marketplace_private.can_provision_initial_shop(v_actor, clock_timestamp()) THEN
    RAISE EXCEPTION 'Trusted active paid Membership required.' USING errcode = '42501';
  END IF;

  INSERT INTO public.shops (owner_id, name, category, description, about)
  VALUES (v_actor, v_name, v_category, v_description, v_about)
  RETURNING * INTO v_shop;

  INSERT INTO marketplace_private.shop_initial_provisioning_commands
    (owner_id, action_id, input_digest, shop_id, completed_at)
  VALUES (v_actor, p_action_id, v_digest, v_shop.id, clock_timestamp());

  RETURN QUERY SELECT v_shop.id, v_shop.owner_id, v_shop.name, v_shop.category,
                      v_shop.description, v_shop.created_at, v_shop.updated_at;
END;
$function$;

-- This function is the current UU public Shop projection helper, extended
-- with About/basic info. Keep the archived_at Listing filter unchanged.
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
