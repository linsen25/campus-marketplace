-- Permit verified Shop owners to upload reserved, unpublished listing images
-- into the existing private listing image bucket. Preserve Resale and legacy paths.
-- Storage INSERT policies are combined as permissive OR, restrictive AND;
-- both the private restrictive guard and the permissive marketplace policy need updating.

ALTER POLICY listing_private_insert_guard ON storage.objects
WITH CHECK (
  bucket_id <> 'listing-images-private'
  OR (
    (SELECT marketplace_private.is_verified_user())
    AND EXISTS (
      SELECT 1
      FROM public.listing_images AS i
      JOIN public.listings AS l ON l.id = i.listing_id
      WHERE i.path = name
        AND i.storage_bucket = bucket_id
        AND i.owner_id = (SELECT auth.uid())
        AND NOT i.ready
        AND l.seller_id = (SELECT auth.uid())
        AND l.published_at IS NULL
        AND l.status = 'available'
        AND (
          l.listing_channel = 'resale'
          OR (
            l.listing_channel = 'shop'
            AND (SELECT marketplace_private.is_shop_operator(l.seller_id))
          )
        )
    )
  )
);

ALTER POLICY marketplace_storage_insert ON storage.objects
WITH CHECK (
  bucket_id IN ('listing-images', 'listing-images-private')
  AND EXISTS (
    SELECT 1
    FROM public.listing_images AS i
    JOIN public.listings AS l ON l.id = i.listing_id
    WHERE i.path = name
      AND i.storage_bucket = bucket_id
      AND i.owner_id = (SELECT auth.uid())
      AND l.seller_id = (SELECT auth.uid())
      AND NOT i.ready
      AND l.published_at IS NULL
      AND l.status = 'available'
      AND (
        (
          l.listing_channel = 'resale'
          AND bucket_id = 'listing-images-private'
          AND (SELECT marketplace_private.is_verified_user())
        )
        OR (
          l.listing_channel = 'shop'
          AND bucket_id IN ('listing-images', 'listing-images-private')
          AND (SELECT marketplace_private.is_shop_operator(l.seller_id))
        )
      )
  )
);
