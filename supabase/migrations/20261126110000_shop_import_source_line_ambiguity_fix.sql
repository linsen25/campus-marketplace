-- Fix ambiguous PL/pgSQL variable in Shop import batch creation.
-- Forward-only: preserve the original 20261126085250 migration.
-- CREATE OR REPLACE preserves the function's existing owner and grants.
CREATE OR REPLACE FUNCTION public.marketplace_create_shop_listing_import_batch(
  p_channel text,
  p_action_id uuid,
  p_rows jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  actor uuid := auth.uid();
  row_input jsonb;
  normalized jsonb := '[]'::jsonb;
  result jsonb;
  v_source_line integer;
  quantity numeric;
BEGIN
  IF actor IS NULL
     OR NOT coalesce(marketplace_private.is_verified_user(), false)
     OR NOT coalesce(marketplace_private.is_shop_operator(actor), false) THEN
    RAISE EXCEPTION 'Owned Shop required.' USING errcode = '42501';
  END IF;

  IF p_channel <> 'shop'
     OR p_action_id IS NULL
     OR jsonb_typeof(p_rows) <> 'array'
     OR jsonb_array_length(p_rows) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Valid Shop import rows and action ID required.' USING errcode = '23514';
  END IF;

  FOR row_input IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
    IF jsonb_typeof(row_input) <> 'object'
       OR jsonb_typeof(row_input->'line') <> 'number'
       OR jsonb_typeof(row_input->'quantity') <> 'number'
       OR (row_input->>'line')::numeric <> trunc((row_input->>'line')::numeric)
       OR (row_input->>'quantity')::numeric <> trunc((row_input->>'quantity')::numeric)
       OR (row_input->>'quantity')::numeric NOT BETWEEN 1 AND 10000 THEN
      RAISE EXCEPTION 'Shop import quantity must be a whole number from 1 to 10,000.' USING errcode = '23514';
    END IF;
    normalized := normalized || jsonb_build_array(row_input - 'quantity');
  END LOOP;

  result := public.marketplace_create_listing_import_batch('shop', p_action_id, normalized);

  FOR row_input IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
    v_source_line := (row_input->>'line')::integer;
    quantity := (row_input->>'quantity')::numeric;

    UPDATE marketplace_private.listing_import_rows AS r
       SET input = jsonb_set(r.input, '{quantity}', to_jsonb(quantity::integer), true)
     WHERE r.batch_id = (result->>'batchId')::uuid
       AND r.source_line = v_source_line
       AND EXISTS (
         SELECT 1
           FROM marketplace_private.listing_import_batches AS b
          WHERE b.id = r.batch_id
            AND b.owner_id = actor
            AND b.listing_channel = 'shop'
       )
       AND (NOT (r.input ? 'quantity') OR r.input->>'quantity' = quantity::text);

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Conflicting Shop import retry.' USING errcode = '23505';
    END IF;
  END LOOP;

  RETURN result;
END;
$function$;
