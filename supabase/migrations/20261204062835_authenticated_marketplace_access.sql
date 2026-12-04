-- UU authenticated marketplace boundary. Forward-only. Exact reviewed definitions.
-- Apply only in coordinated release; never run from a mixed migration directory.
BEGIN;
DO $preflight$
DECLARE r record; f oid;
BEGIN
 FOR r IN SELECT * FROM (VALUES
  ('public.marketplace_browse_resale(text,text,text,text,text,bigint,bigint,text,bigint,integer)','e549b8e8008061dc794b968f0728e540'),
  ('public.marketplace_get_public_reviews(text,uuid,integer,timestamptz,uuid)','02d11936cca9037bae680579a43c2974'),
  ('public.marketplace_get_review_photo_urls(uuid[])','50c5ad103da85b75ff95a70416481680'),
  ('public.marketplace_get_review_summary(text,uuid)','b58eb4ffdc70ed9a3e0942dfb123481c'),
  ('public.marketplace_public_shop(text,jsonb)','b95a383093c1529c522e69ead6307298'),
  ('public.marketplace_public_shop_products(jsonb)','b78d38e091517ce583d6373b85d97f64'),
  ('public.marketplace_public_shops(jsonb)','b18ab7c8b7ca37c984d5fe2b502a1de9'),
  ('public.marketplace_get_review_photo_ids(uuid)','e4cbe38086e17b205b043171e7959736'),
  ('public.marketplace_get_resale_seller_details(uuid)','3bf4e6921f7905c2e452daa8c3d89868'),
  ('marketplace_private.resale_seller_details(uuid)','1f00a838b1b42b2917cb653ecfe9c22d')
 ) v(sig,expected) LOOP
  f:=to_regprocedure(r.sig);
  IF f IS NULL OR md5(replace(pg_get_functiondef(f),chr(13),'')) IS DISTINCT FROM r.expected
     OR NOT has_function_privilege('anon',f,'EXECUTE') OR NOT has_function_privilege('authenticated',f,'EXECUTE')
     OR has_function_privilege('uu_admin_operator',f,'EXECUTE') THEN
   RAISE EXCEPTION 'Unreviewed marketplace RPC baseline: %',r.sig;
  END IF;
 END LOOP;
 FOR r IN SELECT * FROM (VALUES ('listings','listings_public_read','243a5c7cf29fe725a954e372a67effa1'),('listing_images','images_public_read','3ddd169c8db4b074bbfc33b6dea14233'),('profiles','profiles_public_read','b326b5062b2f0e69046810717534cb09')) v(tbl,pol,expected) LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=r.tbl AND p.policyname=r.pol AND p.roles=ARRAY['public']::name[] AND p.cmd='SELECT' AND p.permissive='PERMISSIVE' AND md5(p.qual)=r.expected) THEN
   RAISE EXCEPTION 'Unreviewed RLS baseline: %',r.pol;
  END IF;
  IF NOT has_table_privilege('anon','public.'||r.tbl,'SELECT') OR NOT has_table_privilege('authenticated','public.'||r.tbl,'SELECT') THEN RAISE EXCEPTION 'Unreviewed table grants: %',r.tbl; END IF;
 END LOOP;
 IF md5(replace(pg_get_functiondef('marketplace_private.is_verified_user()'::regprocedure),chr(13),'')) IS DISTINCT FROM 'e434a270be7f4cd5620697da746bf4b1' THEN RAISE EXCEPTION 'Verified-user helper changed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_trigger t WHERE t.tgrelid='public.listing_images'::regclass AND t.tgname='listing_image_bucket' AND t.tgenabled='O' AND NOT t.tgisinternal AND md5(replace(pg_get_functiondef(t.tgfoid),chr(13),''))='235c6d628da418ad5f118c638a81e787') THEN RAISE EXCEPTION 'Private image assignment baseline changed'; END IF;
 IF EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='listing-images') OR EXISTS(SELECT 1 FROM public.listing_images WHERE storage_bucket='listing-images') THEN RAISE EXCEPTION 'Legacy public media present: separate reviewed migration required'; END IF;
 IF NOT EXISTS(SELECT 1 FROM storage.buckets WHERE id='listing-images' AND public) OR NOT EXISTS(SELECT 1 FROM storage.buckets WHERE id='listing-images-private' AND NOT public) THEN RAISE EXCEPTION 'Unreviewed media bucket baseline'; END IF;
 IF to_regprocedure('marketplace_private.marketplace_browse_allowed()') IS NOT NULL THEN RAISE EXCEPTION 'Unexpected existing browse guard'; END IF;
END;
$preflight$;
CREATE FUNCTION marketplace_private.marketplace_browse_allowed() RETURNS boolean
LANGUAGE sql STABLE SET search_path TO '' AS $guard$
 SELECT coalesce(auth.jwt()->>'role'='authenticated',false)
    AND auth.uid() IS NOT NULL
    AND coalesce(auth.jwt()->>'is_anonymous','false')='false'
    AND marketplace_private.is_verified_user()
$guard$;
REVOKE ALL ON FUNCTION marketplace_private.marketplace_browse_allowed() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION marketplace_private.marketplace_browse_allowed() TO authenticated;
ALTER POLICY listings_public_read ON public.listings TO authenticated USING (
 (select marketplace_private.marketplace_browse_allowed()) AND published_at IS NOT NULL AND status='available' AND listing_channel='resale' AND archived_at IS NULL
);
ALTER POLICY images_public_read ON public.listing_images TO authenticated USING (
 (select marketplace_private.marketplace_browse_allowed()) AND ready AND EXISTS(SELECT 1 FROM public.listings l WHERE l.id=listing_images.listing_id AND l.published_at IS NOT NULL AND l.status='available' AND l.archived_at IS NULL)
);
ALTER POLICY profiles_public_read ON public.profiles TO authenticated USING ((select marketplace_private.marketplace_browse_allowed()));
-- Restrictive guards ensure other existing SELECT policies do not admit anonymous sign-ins.
CREATE POLICY marketplace_browse_authenticated_fence ON public.listings AS RESTRICTIVE FOR SELECT TO authenticated USING ((select marketplace_private.marketplace_browse_allowed()));
CREATE POLICY marketplace_browse_authenticated_fence ON public.listing_images AS RESTRICTIVE FOR SELECT TO authenticated USING ((select marketplace_private.marketplace_browse_allowed()));
CREATE POLICY marketplace_browse_authenticated_fence ON public.profiles AS RESTRICTIVE FOR SELECT TO authenticated USING ((select marketplace_private.marketplace_browse_allowed()));
DO $revoke$
DECLARE r record; cols text;
BEGIN
 FOR r IN SELECT unnest(ARRAY['listings','listing_images','profiles']) tbl LOOP
  EXECUTE format('REVOKE SELECT ON TABLE public.%I FROM PUBLIC,anon',r.tbl);
  SELECT string_agg(quote_ident(a.attname),', ' ORDER BY a.attnum) INTO cols FROM pg_attribute a WHERE a.attrelid=to_regclass('public.'||r.tbl) AND a.attnum>0 AND NOT a.attisdropped;
  EXECUTE format('REVOKE SELECT (%s) ON TABLE public.%I FROM PUBLIC,anon',cols,r.tbl);
  IF has_any_column_privilege('anon','public.'||r.tbl,'SELECT') OR NOT has_table_privilege('authenticated','public.'||r.tbl,'SELECT') THEN RAISE EXCEPTION 'Effective table grant not as expected: %',r.tbl; END IF;
 END LOOP;
END;
$revoke$;
DO $rewrite$
DECLARE r record; d text; revised text;
BEGIN
 -- All originals were pinned above. Insert authorization at the first top-level BEGIN only.
 FOR r IN SELECT * FROM (VALUES
  ('public.marketplace_browse_resale(text,text,text,text,text,bigint,bigint,text,bigint,integer)'),
  ('public.marketplace_get_public_reviews(text,uuid,integer,timestamptz,uuid)'),
  ('public.marketplace_get_review_photo_urls(uuid[])'),
  ('public.marketplace_get_review_summary(text,uuid)'),
  ('public.marketplace_public_shop(text,jsonb)'),
  ('public.marketplace_public_shop_products(jsonb)'),
  ('public.marketplace_public_shops(jsonb)')
 ) v(sig) LOOP
  d:=replace(pg_get_functiondef(to_regprocedure(r.sig)),chr(13),'');
  revised:=regexp_replace(d,E'\\n[ \t]*begin[ \t]*\\n',E'\nBEGIN\n  IF NOT marketplace_private.marketplace_browse_allowed() THEN RAISE EXCEPTION ''Verified login required.'' USING ERRCODE=''42501''; END IF;\n','i');
  IF revised=d OR strpos(revised,'IF NOT marketplace_private.marketplace_browse_allowed()')=0 THEN RAISE EXCEPTION 'Guard insertion anchor absent: %',r.sig; END IF;
  EXECUTE revised;
 END LOOP;
 -- These two SQL projections can safely return no records for a non-verified user.
 d:=replace(pg_get_functiondef('public.marketplace_get_review_photo_ids(uuid)'::regprocedure),chr(13),'');
 revised:=replace(d,'where r.id=p_review_id and r.moderation_status=''visible'';', 'where r.id=p_review_id and r.moderation_status=''visible'' and (select marketplace_private.marketplace_browse_allowed());');
 IF revised=d THEN RAISE EXCEPTION 'Review photo guard anchor missing'; END IF; EXECUTE revised;
 d:=replace(pg_get_functiondef('marketplace_private.resale_seller_details(uuid)'::regprocedure),chr(13),'');
 revised:=replace(d,'where p.id = p_seller and p.username is not null;', 'where p.id = p_seller and p.username is not null and (select marketplace_private.marketplace_browse_allowed());');
 IF revised=d THEN RAISE EXCEPTION 'Seller details guard anchor missing'; END IF; EXECUTE revised;
 FOR r IN SELECT * FROM (VALUES ('public.marketplace_browse_resale(text,text,text,text,text,bigint,bigint,text,bigint,integer)'),('public.marketplace_get_public_reviews(text,uuid,integer,timestamptz,uuid)'),('public.marketplace_get_review_photo_urls(uuid[])'),('public.marketplace_get_review_summary(text,uuid)'),('public.marketplace_public_shop(text,jsonb)'),('public.marketplace_public_shop_products(jsonb)'),('public.marketplace_public_shops(jsonb)'),('public.marketplace_get_review_photo_ids(uuid)'),('public.marketplace_get_resale_seller_details(uuid)'),('marketplace_private.resale_seller_details(uuid)')) v(sig) LOOP
  EXECUTE 'REVOKE EXECUTE ON FUNCTION '||r.sig||' FROM PUBLIC,anon';
  IF has_function_privilege('anon',r.sig,'EXECUTE') OR NOT has_function_privilege('authenticated',r.sig,'EXECUTE') THEN RAISE EXCEPTION 'Effective RPC grant not as expected: %',r.sig; END IF;
 END LOOP;
END;
$rewrite$;
UPDATE storage.buckets SET public=false WHERE id='listing-images' AND public;
-- Registration username check and pure search utilities intentionally unchanged.
DO $post$
BEGIN
 IF NOT has_function_privilege('anon','public.marketplace_username_available(text)','EXECUTE') THEN RAISE EXCEPTION 'Registration username check lost'; END IF;
 IF EXISTS(SELECT 1 FROM storage.buckets WHERE id IN ('listing-images','listing-images-private') AND public) THEN RAISE EXCEPTION 'Public marketplace media bucket remains'; END IF;
END;
$post$;
COMMIT;
