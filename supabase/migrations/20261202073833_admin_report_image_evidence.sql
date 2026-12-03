-- Retain only the selected reported image, independently of the public object.
-- Source identity is captured at report insertion, never reconstructed later.
create table marketplace_private.report_image_evidence (
 report_id uuid primary key references marketplace_private.content_reports(id) on delete restrict,
 source_bucket text, source_path text, source_id uuid, source_version text,
 state text not null check(state in ('pending','saved','unavailable')),
 mime text, image_bytes bytea, sha256_hex text, saved_at timestamptz,
 captured_at timestamptz not null default clock_timestamp(),
 check(source_bucket is null or source_bucket in ('listing-images','listing-images-private','review-photos','shop-logos','profile-avatars')),
 check(state='unavailable' or (source_bucket is not null and source_path is not null and source_id is not null and source_version is not null)),
 check((state='saved' and image_bytes is not null and sha256_hex is not null and mime is not null and mime in ('image/jpeg','image/png','image/webp') and octet_length(image_bytes) between 12 and 3145728 and sha256_hex=encode(sha256(image_bytes),'hex') and saved_at is not null) or (state<>'saved' and mime is null and image_bytes is null and sha256_hex is null and saved_at is null))
);
alter table marketplace_private.report_image_evidence enable row level security;
revoke all on marketplace_private.report_image_evidence from public,anon,authenticated,service_role;
create function marketplace_private.capture_report_image_source() returns trigger
language plpgsql security definer set search_path='' as $fn$
declare bucket text; path text; obj uuid; ver text;
begin
 if new.reason not in ('photo','logo','avatar') then return new; end if;
 if new.target_kind='product' and new.reason='photo' then
  select i.storage_bucket,i.path into bucket,path from public.listing_images i where i.id=new.photo_id and i.listing_id=new.target_id and i.owner_id=new.target_owner_id and i.ready for share;
 elsif new.target_kind='review' and new.reason='photo' then
  select 'review-photos',p.object_path into bucket,path from marketplace_private.review_photo_sets s join marketplace_private.review_photos p on p.order_id=s.order_id where p.id=new.photo_id and new.target_id in(s.service_review_id,s.product_review_id) for share of p;
 elsif new.target_kind='shop' and new.reason='logo' then
  select 'shop-logos',s.logo_path into bucket,path from public.shops s where s.id=new.target_id and s.owner_id=new.target_owner_id;
 elsif new.target_kind='seller' and new.reason='avatar' then
  select 'profile-avatars',p.avatar_path into bucket,path from public.profiles p where p.id=new.target_id;
 end if;
 if bucket in ('listing-images','listing-images-private','review-photos','shop-logos','profile-avatars') and nullif(path,'') is not null then
  select o.id,o.version into obj,ver from storage.objects o where o.bucket_id=bucket and o.name=path for share;
 else bucket:=null; path:=null; end if;
 insert into marketplace_private.report_image_evidence(report_id,source_bucket,source_path,source_id,source_version,state)
 values(new.id,bucket,path,obj,ver,case when obj is not null and nullif(ver,'') is not null then 'pending' else 'unavailable' end);
 return new;
end;$fn$;
revoke all on function marketplace_private.capture_report_image_source() from public,anon,authenticated,service_role;
create trigger report_capture_image_source after insert on marketplace_private.content_reports for each row execute function marketplace_private.capture_report_image_source();
-- Service-only, but still bind the authenticated actor to the original report or authorized moderator.
create function marketplace_private.report_image_capture_allowed(p_report_id uuid,p_actor uuid) returns boolean
language sql stable security definer set search_path='' as $fn$
 select p_actor is not null and exists(select 1 from auth.users u where u.id=p_actor and u.email_confirmed_at is not null)
 and exists(select 1 from marketplace_private.content_reports r where r.id=p_report_id and (r.reporter_id=p_actor or (exists(select 1 from marketplace_private.content_report_moderators m where m.user_id=p_actor) and marketplace_private.admin_report_visible(r,p_actor))));
$fn$;
revoke all on function marketplace_private.report_image_capture_allowed(uuid,uuid) from public,anon,authenticated,service_role;
create function public.marketplace_report_image_capture_source(p_report_id uuid,p_actor uuid) returns jsonb
language plpgsql security definer set search_path='' as $fn$
declare e marketplace_private.report_image_evidence;
begin
 if not marketplace_private.report_image_capture_allowed(p_report_id,p_actor) then raise exception 'Report unavailable.' using errcode='42501'; end if;
 select * into e from marketplace_private.report_image_evidence where report_id=p_report_id for update;
 if not found then return jsonb_build_object('state','none'); end if;
 if e.state='pending' and not exists(select 1 from storage.objects o where o.id=e.source_id and o.bucket_id=e.source_bucket and o.name=e.source_path and o.version=e.source_version) then
  update marketplace_private.report_image_evidence set state='unavailable' where report_id=p_report_id; e.state:='unavailable';
 end if;
 if e.state<>'pending' then return jsonb_build_object('state',e.state); end if;
 return jsonb_build_object('state','pending','bucket',e.source_bucket,'path',e.source_path);
end;$fn$;
create function public.marketplace_report_image_capture_finish(p_report_id uuid,p_actor uuid,p_mime text,p_base64 text) returns jsonb
language plpgsql security definer set search_path='' as $fn$
declare e marketplace_private.report_image_evidence; b bytea; valid boolean;
begin
 if not marketplace_private.report_image_capture_allowed(p_report_id,p_actor) then raise exception 'Report unavailable.' using errcode='42501'; end if;
 select * into e from marketplace_private.report_image_evidence where report_id=p_report_id for update;
 if not found then return jsonb_build_object('state','none'); end if;
 if e.state<>'pending' then return jsonb_build_object('state',e.state); end if;
 -- Recheck after downloading bytes. A different object/version cannot be accepted.
 perform 1 from storage.objects o where o.id=e.source_id and o.bucket_id=e.source_bucket and o.name=e.source_path and o.version=e.source_version for share;
 if not found then update marketplace_private.report_image_evidence set state='unavailable' where report_id=p_report_id; return jsonb_build_object('state','unavailable'); end if;
 if p_base64 is null or char_length(p_base64)>4194304 or p_mime is null then raise exception 'Invalid image.' using errcode='23514'; end if;
 b:=decode(p_base64,'base64');
 if octet_length(b) not between 12 and 3145728 then raise exception 'Invalid image size.' using errcode='23514'; end if;
 valid:=case p_mime when 'image/jpeg' then substring(b from 1 for 3)=decode('ffd8ff','hex') when 'image/png' then substring(b from 1 for 8)=decode('89504e470d0a1a0a','hex') when 'image/webp' then substring(b from 1 for 4)=decode('52494646','hex') and substring(b from 9 for 4)=decode('57454250','hex') else false end;
 if not valid then raise exception 'Invalid image format.' using errcode='23514'; end if;
 update marketplace_private.report_image_evidence set state='saved',mime=p_mime,image_bytes=b,sha256_hex=encode(sha256(b),'hex'),saved_at=clock_timestamp() where report_id=p_report_id;
 return jsonb_build_object('state','saved');
end;$fn$;
revoke all on function public.marketplace_report_image_capture_source(uuid,uuid),public.marketplace_report_image_capture_finish(uuid,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_report_image_capture_source(uuid,uuid),public.marketplace_report_image_capture_finish(uuid,uuid,text,text) to service_role;
create function public.marketplace_admin_report_image(p_report_id uuid,p_include_image boolean) returns jsonb
language plpgsql stable security definer set search_path='' as $fn$
declare a jsonb:=marketplace_private.admin_console_access(); r marketplace_private.content_reports; e marketplace_private.report_image_evidence; result jsonb;
begin
 if not (a->>'reports')::boolean or p_include_image is null then raise exception 'Report unavailable.' using errcode='42501'; end if;
 select * into r from marketplace_private.content_reports x where x.id=p_report_id and marketplace_private.admin_report_visible(x,auth.uid());
 if not found then raise exception 'Report unavailable.' using errcode='42501'; end if;
 select * into e from marketplace_private.report_image_evidence where report_id=r.id;
 if not found then return jsonb_build_object('viewerId',auth.uid(),'reportId',r.id,'state',case when r.reason in ('photo','logo','avatar') then 'legacy' else 'none' end); end if;
 result:=jsonb_build_object('viewerId',auth.uid(),'reportId',r.id,'state',e.state,'savedAt',e.saved_at,'sha256',e.sha256_hex,'mime',e.mime);
 if p_include_image and e.state='saved' then result:=result||jsonb_build_object('base64',encode(e.image_bytes,'base64')); end if;
 return result;
end;$fn$;
revoke all on function public.marketplace_admin_report_image(uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_admin_report_image(uuid,boolean) to authenticated;
notify pgrst,'reload schema';
