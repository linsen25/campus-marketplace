-- Forward-only public text safety completion.  This extends the deployed
-- receipt model without changing the earlier candidate migrations.
begin;

create table marketplace_private.content_safety_manual_reviews (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references public.profiles(id) on delete cascade,
  signup_ticket_hash text,
  surface text not null check (surface in ('listing_text','shop_text','profile_text','review_text','review_reply')),
  subject_key text not null check (octet_length(subject_key) between 1 and 200),
  digest text not null check (digest ~ '^[a-f0-9]{64}$'),
  candidate_text text not null check (octet_length(candidate_text) between 1 and 32768),
  policy_version text not null check (policy_version='uu-public-content-draft-1'),
  reason text not null check (char_length(reason) between 1 and 120),
  state text not null default 'pending' check (state in ('pending','approved','rejected','consumed')),
  submitted_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  decided_at timestamptz,
  decided_by uuid,
  decision_reason text,
  consumed_at timestamptz,
  check ((owner_id is null) <> (signup_ticket_hash is null)),
  check (signup_ticket_hash is null or signup_ticket_hash ~ '^[a-f0-9]{64}$'),
  check ((state='pending' and decided_at is null and decided_by is null and decision_reason is null and consumed_at is null)
      or (state='approved' and decided_at is not null and decided_by is not null and decision_reason is not null and consumed_at is null)
      or (state='rejected' and decided_at is not null and decided_by is not null and decision_reason is not null and consumed_at is null)
      or (state='consumed' and decided_at is not null and decided_by is not null and decision_reason is not null and consumed_at is not null))
);
create unique index content_safety_manual_reviews_owner_identity
  on marketplace_private.content_safety_manual_reviews(owner_id,surface,subject_key,digest,policy_version)
  where owner_id is not null;
create unique index content_safety_manual_reviews_signup_identity
  on marketplace_private.content_safety_manual_reviews(signup_ticket_hash,digest,policy_version)
  where signup_ticket_hash is not null;
create index content_safety_manual_reviews_pending_cursor
  on marketplace_private.content_safety_manual_reviews(state,submitted_at desc,id desc);
alter table marketplace_private.content_safety_manual_reviews enable row level security;
revoke all on marketplace_private.content_safety_manual_reviews from public,anon,authenticated,service_role,uu_admin_operator;

create table marketplace_private.content_safety_manual_review_actions (
  action_id uuid primary key,
  review_id uuid not null references marketplace_private.content_safety_manual_reviews(id),
  actor_id uuid not null,
  decision text not null check (decision in ('approve','reject')),
  reason text not null check (char_length(reason) between 1 and 1000),
  created_at timestamptz not null default clock_timestamp()
);
alter table marketplace_private.content_safety_manual_review_actions enable row level security;
revoke all on marketplace_private.content_safety_manual_review_actions from public,anon,authenticated,service_role,uu_admin_operator;

create table marketplace_private.content_safety_signup_authorizations (
  ticket_hash text not null check (ticket_hash ~ '^[a-f0-9]{64}$'),
  digest text not null check (digest ~ '^[a-f0-9]{64}$'),
  username text not null check (username ~ '^[A-Za-z0-9_]{3,20}$'),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  primary key(ticket_hash,digest),
  check(expires_at > created_at and expires_at <= created_at + interval '24 hours')
);
alter table marketplace_private.content_safety_signup_authorizations enable row level security;
revoke all on marketplace_private.content_safety_signup_authorizations from public,anon,authenticated,service_role,uu_admin_operator;

-- The signup API is anonymous before Auth creates a user.  This status bit
-- exposes no content or authorization and lets the server distinguish a
-- pre-deployment database from an enforced write boundary.
grant execute on function public.marketplace_review_content_safety_status() to anon;

create or replace function marketplace_private.require_content_safety_text(
  p_owner_id uuid,p_surface text,p_subject_key text,p_actual_text text
) returns void language plpgsql security definer set search_path='' as $fn$
declare approved marketplace_private.content_safety_manual_reviews;
begin
 if p_actual_text is null or octet_length(p_actual_text) not between 1 and 32768 then
   raise exception 'Content safety approval is required.' using errcode='23514';
 end if;
 perform 1 from marketplace_private.content_safety_text_receipts r
  where r.owner_id=p_owner_id and r.surface=p_surface and r.subject_key=p_subject_key
    and r.digest=encode(sha256(convert_to(p_actual_text,'UTF8')),'hex')
    and r.policy_version='uu-public-content-draft-1' and r.decision='allow'
    and r.expires_at>clock_timestamp() for share;
 if found then return; end if;
 select * into approved from marketplace_private.content_safety_manual_reviews r
  where r.owner_id=p_owner_id and r.surface=p_surface and r.subject_key=p_subject_key
    and r.digest=encode(sha256(convert_to(p_actual_text,'UTF8')),'hex')
    and r.policy_version='uu-public-content-draft-1' and r.state='approved'
    and r.expires_at>clock_timestamp() for update;
 if found then
   update marketplace_private.content_safety_manual_reviews set state='consumed',consumed_at=clock_timestamp() where id=approved.id;
   return;
 end if;
 raise exception 'Content safety approval is required.' using errcode='23514';
end;$fn$;
revoke all on function marketplace_private.require_content_safety_text(uuid,text,text,text) from public,anon,authenticated,service_role,uu_admin_operator;

create function public.marketplace_queue_content_safety_text_review(
 p_owner_id uuid,p_surface text,p_subject_key text,p_digest text,p_policy_version text,p_content text,p_reason text,p_checked_at timestamptz
) returns jsonb language plpgsql security definer set search_path='' as $fn$
declare row marketplace_private.content_safety_manual_reviews;
begin
 if p_owner_id is null or p_surface is null or p_surface not in ('listing_text','shop_text','profile_text','review_text','review_reply') or p_subject_key is null or octet_length(p_subject_key) not between 1 and 200 or p_digest is null or p_digest !~ '^[a-f0-9]{64}$' or p_policy_version is null or p_policy_version<>'uu-public-content-draft-1' or p_content is null or octet_length(p_content) not between 1 and 32768 or encode(sha256(convert_to(p_content,'UTF8')),'hex')<>p_digest or p_reason is null or char_length(p_reason) not between 1 and 120 or p_checked_at is null or not isfinite(p_checked_at) or p_checked_at>clock_timestamp()+interval '5 seconds' then
   raise exception 'Invalid content safety review.' using errcode='23514';
 end if;
 select * into row from marketplace_private.content_safety_manual_reviews r where r.owner_id=p_owner_id and r.surface=p_surface and r.subject_key=p_subject_key and r.digest=p_digest and r.policy_version=p_policy_version for update;
 if found then return jsonb_build_object('id',row.id,'state',row.state); end if;
 insert into marketplace_private.content_safety_manual_reviews(owner_id,surface,subject_key,digest,candidate_text,policy_version,reason,expires_at)
 values(p_owner_id,p_surface,p_subject_key,p_digest,p_content,p_policy_version,p_reason,clock_timestamp()+interval '7 days') returning * into row;
 return jsonb_build_object('id',row.id,'state',row.state);
end;$fn$;
revoke all on function public.marketplace_queue_content_safety_text_review(uuid,text,text,text,text,text,text,timestamptz) from public,anon,authenticated,service_role,uu_admin_operator;
grant execute on function public.marketplace_queue_content_safety_text_review(uuid,text,text,text,text,text,text,timestamptz) to service_role;

create function public.marketplace_record_pending_signup_content_safety(
 p_ticket text,p_username text,p_digest text,p_policy_version text,p_decision text,p_reason text,p_checked_at timestamptz
) returns jsonb language plpgsql security definer set search_path='' as $fn$
declare ticket_hash text; row marketplace_private.content_safety_manual_reviews;
begin
 if p_ticket is null or p_ticket !~ '^[a-f0-9]{64}$' or p_username is null or p_username !~ '^[A-Za-z0-9_]{3,20}$' or p_digest is null or p_digest<>encode(sha256(convert_to(p_username,'UTF8')),'hex') or p_policy_version is null or p_policy_version<>'uu-public-content-draft-1' or p_decision is null or p_decision not in ('allow','review','reject') or p_reason is null or char_length(p_reason) not between 1 and 120 or p_checked_at is null or not isfinite(p_checked_at) or p_checked_at>clock_timestamp()+interval '5 seconds' then raise exception 'Invalid pending signup content safety decision.' using errcode='23514'; end if;
 ticket_hash:=encode(sha256(convert_to(p_ticket,'UTF8')),'hex');
 if p_decision='reject' then return jsonb_build_object('state','rejected'); end if;
 if p_decision='allow' then
   insert into marketplace_private.content_safety_signup_authorizations(ticket_hash,digest,username,expires_at) values(ticket_hash,p_digest,p_username,clock_timestamp()+interval '15 minutes') on conflict(ticket_hash,digest) do update set username=excluded.username,expires_at=excluded.expires_at,created_at=clock_timestamp();
   return jsonb_build_object('state','allow');
 end if;
 select * into row from marketplace_private.content_safety_manual_reviews r where r.signup_ticket_hash=ticket_hash and r.digest=p_digest and r.policy_version=p_policy_version for update;
 if found then return jsonb_build_object('id',row.id,'state',row.state); end if;
 insert into marketplace_private.content_safety_manual_reviews(signup_ticket_hash,surface,subject_key,digest,candidate_text,policy_version,reason,expires_at)
 values(ticket_hash,'profile_text','signup:'||ticket_hash,p_digest,p_username,p_policy_version,p_reason,clock_timestamp()+interval '24 hours') returning * into row;
 return jsonb_build_object('id',row.id,'state','pending');
end;$fn$;
revoke all on function public.marketplace_record_pending_signup_content_safety(text,text,text,text,text,text,timestamptz) from public,anon,authenticated,service_role,uu_admin_operator;
grant execute on function public.marketplace_record_pending_signup_content_safety(text,text,text,text,text,text,timestamptz) to service_role;

create function marketplace_private.require_pending_signup_content_safety(p_ticket text,p_username text) returns void language plpgsql security definer set search_path='' as $fn$
declare ticket_hash text; digest_text text; authorization marketplace_private.content_safety_signup_authorizations; review marketplace_private.content_safety_manual_reviews;
begin
 if p_ticket !~ '^[a-f0-9]{64}$' or p_username !~ '^[A-Za-z0-9_]{3,20}$' then raise exception 'Content safety approval is required.' using errcode='23514'; end if;
 ticket_hash:=encode(sha256(convert_to(p_ticket,'UTF8')),'hex'); digest_text:=encode(sha256(convert_to(p_username,'UTF8')),'hex');
 select * into authorization from marketplace_private.content_safety_signup_authorizations a where a.ticket_hash=ticket_hash and a.digest=digest_text and a.username=p_username and a.expires_at>clock_timestamp() and a.consumed_at is null for update;
 if found then
   update marketplace_private.content_safety_signup_authorizations set consumed_at=clock_timestamp() where ticket_hash=authorization.ticket_hash and digest=authorization.digest;
   return;
 end if;
 select * into review from marketplace_private.content_safety_manual_reviews r where r.signup_ticket_hash=ticket_hash and r.digest=digest_text and r.candidate_text=p_username and r.state='approved' and r.expires_at>clock_timestamp() for update;
 if found then
   update marketplace_private.content_safety_manual_reviews set state='consumed',consumed_at=clock_timestamp() where id=review.id;
   return;
 end if;
 raise exception 'Content safety approval is required.' using errcode='23514';
end;$fn$;
revoke all on function marketplace_private.require_pending_signup_content_safety(text,text) from public,anon,authenticated,service_role,uu_admin_operator;

create function public.marketplace_pending_signup_content_safety_owner(p_ticket text,p_email text) returns uuid language plpgsql security definer set search_path='' as $fn$
declare actor uuid; verified_at timestamptz; own_email text;
begin
 if p_ticket !~ '^[a-f0-9]{64}$' then raise exception 'Pending signup unavailable.' using errcode='42501'; end if;
 select s.user_id into actor from marketplace_private.pending_signup_controls s where s.ticket_hash=encode(sha256(convert_to(p_ticket,'UTF8')),'hex') and s.expires_at>clock_timestamp();
 if actor is null then raise exception 'Pending signup unavailable.' using errcode='42501'; end if;
 select email,email_confirmed_at into own_email,verified_at from auth.users where id=actor for share;
 if not found or verified_at is not null or lower(own_email) is distinct from lower(p_email) or lower(own_email)!~'^[^[:space:]@]+@uwo[.]ca$' then raise exception 'Pending signup unavailable.' using errcode='42501'; end if;
 return actor;
end;$fn$;
revoke all on function public.marketplace_pending_signup_content_safety_owner(text,text) from public,anon,authenticated,service_role,uu_admin_operator;
grant execute on function public.marketplace_pending_signup_content_safety_owner(text,text) to service_role;

-- Preserve the isolated administrator identity path and the pending-signup
-- ticket lifecycle while making every marketplace username write receipt-bound.
create or replace function marketplace_private.create_profile() returns trigger language plpgsql security definer set search_path='' as $fn$
declare chosen text; ticket text;
begin
 if lower(coalesce(new.email,'')) like '%@admin.uu.invalid' then
   if exists(select 1 from marketplace_private.admin_operator_identities i where i.auth_id=new.id and i.username||'@admin.uu.invalid'=lower(new.email)) then return new; end if;
   raise exception 'Reserved administrator identity.' using errcode='42501';
 end if;
 chosen:=new.raw_user_meta_data->>'username'; ticket:=new.raw_user_meta_data->>'pending_signup_ticket';
 if chosen is null or ticket !~ '^[0-9a-f]{64}$' or coalesce((new.raw_user_meta_data->>'marketplace_signup')::boolean,false) is not true then raise exception 'Username is required.' using errcode='23514'; end if;
 insert into public.profiles(id,display_name,username) values(new.id,chosen,chosen);
 if new.email_confirmed_at is null then insert into marketplace_private.pending_signup_controls(user_id,ticket_hash) values(new.id,encode(sha256(convert_to(ticket,'UTF8')),'hex')); end if;
 update auth.users set raw_user_meta_data=raw_user_meta_data-'pending_signup_ticket' where id=new.id;
 return new;
end;$fn$;
revoke all on function marketplace_private.create_profile() from public,anon,authenticated,service_role,uu_admin_operator;

create or replace function marketplace_private.protect_username_identity() returns trigger language plpgsql security definer set search_path='' as $fn$
declare pending_correction boolean:=false; ticket text;
begin
 if tg_op='UPDATE' and new.username is not distinct from old.username then
   if new.username_changed_at is distinct from old.username_changed_at then raise exception 'Username cooldown cannot be changed directly.' using errcode='42501'; end if;
   if new.username is not null then new.display_name:=new.username; end if; return new;
 end if;
 if not marketplace_private.username_valid(new.username) then raise exception 'Use 3-20 letters, numbers, or underscores.' using errcode='23514'; end if;
 if marketplace_private.username_reserved(new.username) then raise exception 'That username is reserved.' using errcode='23514'; end if;
 perform pg_catalog.pg_advisory_xact_lock(644032001);
 if tg_op='INSERT' then
   select raw_user_meta_data->>'pending_signup_ticket' into ticket from auth.users where id=new.id;
   perform marketplace_private.require_pending_signup_content_safety(ticket,new.username);
 elsif tg_op='UPDATE' then
   select exists(select 1 from marketplace_private.pending_signup_controls s join auth.users u on u.id=s.user_id where s.user_id=new.id and s.correction_transaction=txid_current() and u.email_confirmed_at is null) into pending_correction;
   if not pending_correction then perform marketplace_private.require_content_safety_text(new.id,'profile_text',new.id::text||':username',new.username); end if;
 end if;
 if not pending_correction and tg_op='UPDATE' and old.username_changed_at is not null and now()<old.username_changed_at+interval '168 hours' then raise exception 'You can change your username again on %.',old.username_changed_at+interval '168 hours' using errcode='P0001',detail=(old.username_changed_at+interval '168 hours')::text; end if;
 if exists(select 1 from public.profiles p where p.username_normalized=lower(new.username) and p.id<>new.id) or exists(select 1 from marketplace_private.username_history h where h.previous_username_normalized=lower(new.username) and (tg_op='INSERT' or h.profile_id<>new.id or auth.uid() is distinct from new.id) and h.released_at>now()-interval '30 days') then raise exception 'That username is already taken.' using errcode='23505'; end if;
 if not pending_correction and tg_op='UPDATE' and old.username is not null then insert into marketplace_private.username_history(profile_id,previous_username_normalized) values(old.id,lower(old.username)); end if;
 new.display_name:=new.username;new.username_changed_at:=now();return new;
end;$fn$;
revoke all on function marketplace_private.protect_username_identity() from public,anon,authenticated,service_role,uu_admin_operator;

create function marketplace_private.guard_resale_seller_profile_content_safety() returns trigger language plpgsql security definer set search_path='' as $fn$
declare text_value text:=coalesce(new.about,'')||E'\n'||coalesce(new.story,'');
begin
 if tg_op='UPDATE' and (new.about,new.story) is not distinct from (old.about,old.story) then return new; end if;
 if btrim(text_value)<>'' then perform marketplace_private.require_content_safety_text(new.user_id,'profile_text',new.user_id::text||':resale-seller-profile',text_value); end if;
 return new;
end;$fn$;
revoke all on function marketplace_private.guard_resale_seller_profile_content_safety() from public,anon,authenticated,service_role,uu_admin_operator;
create trigger uu_resale_seller_profile_content_safety before insert or update of about,story on public.resale_seller_profiles for each row execute function marketplace_private.guard_resale_seller_profile_content_safety();

-- A CSV row that needs manual review remains an unpublished draft. Its import
-- action and media stay bound to the row, but it cannot be treated as a
-- failed or public result. The ordinary listing-finalization trigger consumes
-- an approval only for the exact held text.
alter table marketplace_private.listing_import_rows drop constraint listing_import_rows_status_check;
alter table marketplace_private.listing_import_rows add constraint listing_import_rows_status_check check (status in ('awaiting_media','ready_to_create','creating','pending_review','created','failed','cancelled'));

create or replace function public.marketplace_record_listing_import_row(p_batch_id uuid,p_source_line integer,p_listing_id uuid,p_error text default null)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare actor uuid:=auth.uid(); b marketplace_private.listing_import_batches; r marketplace_private.listing_import_rows;
begin
  if actor is null or p_batch_id is null or p_source_line is null then raise exception 'Invalid listing import row.' using errcode='23514'; end if;
  select * into b from marketplace_private.listing_import_batches where id=p_batch_id and owner_id=actor for key share;
  if not found then raise exception 'Listing import batch not found.' using errcode='42501'; end if;
  select * into r from marketplace_private.listing_import_rows where batch_id=b.id and source_line=p_source_line for update;
  if not found then raise exception 'Listing import row not found.' using errcode='42501'; end if;
  if r.created_listing_id is not null and r.created_listing_id is distinct from p_listing_id then raise exception 'Conflicting listing import retry.' using errcode='23505'; end if;
  if r.status='pending_review' and p_error is null then raise exception 'Listing import row is awaiting administrator review.' using errcode='23514'; end if;
  if p_error is not null then
    if length(p_error)>1000 then raise exception 'Listing import error is invalid.' using errcode='23514'; end if;
    update marketplace_private.listing_import_rows set status='failed',error_code='creation_failed',error_summary=p_error,updated_at=clock_timestamp() where id=r.id;
    return jsonb_build_object('state','failed');
  end if;
  if p_listing_id is null or not exists(
    select 1 from public.listings l where l.id=p_listing_id and l.seller_id=actor and ((b.listing_channel='resale' and l.listing_channel='resale' and l.import_action_id=r.creation_action_id) or (b.listing_channel='shop' and l.listing_channel='shop' and l.id=r.creation_action_id))
  ) then raise exception 'Imported Listing action does not match this row.' using errcode='23514'; end if;
  update marketplace_private.listing_import_rows set status='creating',created_listing_id=p_listing_id,updated_at=clock_timestamp() where id=r.id;
  return jsonb_build_object('state','creating','listingId',p_listing_id);
end;$fn$;

create or replace function public.marketplace_claim_listing_import_row(p_batch_id uuid,p_source_line integer)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare actor uuid:=auth.uid(); b marketplace_private.listing_import_batches; r marketplace_private.listing_import_rows; review_state text;
begin
  if actor is null or p_batch_id is null or p_source_line is null then raise exception 'Invalid listing import row.' using errcode='23514'; end if;
  select * into b from marketplace_private.listing_import_batches where id=p_batch_id and owner_id=actor for key share;
  if not found then raise exception 'Listing import batch not found.' using errcode='42501'; end if;
  select * into r from marketplace_private.listing_import_rows where batch_id=b.id and source_line=p_source_line for update;
  if not found then raise exception 'Listing import row not found.' using errcode='42501'; end if;
  if r.status='created' then return jsonb_build_object('state','created','listingId',r.created_listing_id,'actionId',r.creation_action_id,'input',r.input,'channel',b.listing_channel); end if;
  if r.status='pending_review' then
    select m.state into review_state from marketplace_private.content_safety_manual_reviews m
     where m.owner_id=actor and m.surface='listing_text' and m.subject_key=r.created_listing_id::text||':public_text' and m.state in ('pending','approved','rejected') and m.expires_at>clock_timestamp()
     order by m.submitted_at desc limit 1 for update;
    if review_state='approved' then
      update marketplace_private.listing_import_rows set status='creating',error_code=null,error_summary=null,updated_at=clock_timestamp() where id=r.id;
    elsif review_state='rejected' then
      update marketplace_private.listing_import_rows set status='failed',error_code='content_safety_rejected',error_summary='Content safety review was rejected. Revise this row and import it again.',updated_at=clock_timestamp() where id=r.id;
      raise exception 'Content safety review was rejected.' using errcode='23514';
    else
      return jsonb_build_object('state','pending_review','listingId',r.created_listing_id,'actionId',r.creation_action_id,'input',r.input,'channel',b.listing_channel);
    end if;
  elsif r.status not in ('awaiting_media','failed','creating') then raise exception 'Listing import row is not ready.' using errcode='23514';
  else
    update marketplace_private.listing_import_rows set status='creating',error_code=null,error_summary=null,updated_at=clock_timestamp() where id=r.id;
  end if;
  update marketplace_private.listing_import_batches set status='processing',updated_at=clock_timestamp() where id=b.id and status in ('awaiting_media','ready_to_create','failed');
  return jsonb_build_object('state','creating','listingId',r.created_listing_id,'actionId',r.creation_action_id,'input',r.input,'channel',b.listing_channel);
end;$fn$;

create function public.marketplace_hold_listing_import_row_for_content_safety(p_batch_id uuid,p_source_line integer,p_listing_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare actor uuid:=auth.uid(); r marketplace_private.listing_import_rows;
begin
  if actor is null or p_batch_id is null or p_source_line is null or p_listing_id is null then raise exception 'Invalid listing import row.' using errcode='23514'; end if;
  select r0.* into r from marketplace_private.listing_import_rows r0 join marketplace_private.listing_import_batches b on b.id=r0.batch_id where r0.batch_id=p_batch_id and r0.source_line=p_source_line and b.owner_id=actor for update;
  if not found or r.created_listing_id is distinct from p_listing_id or r.status not in ('creating','pending_review') or not exists(select 1 from public.listings l where l.id=p_listing_id and l.seller_id=actor and l.published_at is null) then raise exception 'Listing import row is unavailable.' using errcode='42501'; end if;
  if not exists(select 1 from marketplace_private.content_safety_manual_reviews m where m.owner_id=actor and m.surface='listing_text' and m.subject_key=p_listing_id::text||':public_text' and m.state='pending' and m.expires_at>clock_timestamp()) then raise exception 'Content safety review is unavailable.' using errcode='23514'; end if;
  update marketplace_private.listing_import_rows set status='pending_review',error_code='content_safety_pending_review',error_summary='Awaiting administrator review.',updated_at=clock_timestamp() where id=r.id;
  return jsonb_build_object('state','pending_review','listingId',p_listing_id);
end;$fn$;
revoke all on function public.marketplace_hold_listing_import_row_for_content_safety(uuid,integer,uuid) from public,anon,service_role;
grant execute on function public.marketplace_hold_listing_import_row_for_content_safety(uuid,integer,uuid) to authenticated;

create function public.marketplace_admin_content_safety_reviews(p_state text,p_limit integer,p_cursor_at timestamptz,p_cursor_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare access jsonb:=marketplace_private.admin_console_access(); result jsonb;
begin
 if not coalesce((access->>'reports')::boolean,false) then raise exception 'Administrator permission required.' using errcode='42501'; end if;
 if p_state is null or p_state not in ('pending','all') or p_limit is null or p_limit not between 1 and 50 or (p_cursor_at is null)<>(p_cursor_id is null) or (p_cursor_at is not null and not isfinite(p_cursor_at)) then raise exception 'Invalid content safety review request.' using errcode='23514'; end if;
 with candidates as (select r.* from marketplace_private.content_safety_manual_reviews r where (p_state='all' or r.state=p_state) and (p_cursor_at is null or (r.submitted_at,r.id)<(p_cursor_at,p_cursor_id)) order by r.submitted_at desc,r.id desc limit p_limit+1), numbered as (select c.*,row_number() over(order by submitted_at desc,id desc) rn from candidates c)
 select jsonb_build_object('access',access,'rows',coalesce(jsonb_agg(jsonb_build_object('id',id,'ownerId',owner_id,'surface',surface,'subjectKey',case when signup_ticket_hash is null then subject_key else 'signup' end,'content',candidate_text,'reason',reason,'state',state,'submittedAt',submitted_at,'expiresAt',expires_at,'decidedAt',decided_at,'decisionReason',decision_reason) order by rn) filter(where rn<=p_limit),'[]'::jsonb),'next',case when count(*)>p_limit then (select jsonb_build_object('at',submitted_at,'id',id) from numbered where rn=p_limit) else null end) into result from numbered;
 return result;
end;$fn$;
create function public.marketplace_admin_decide_content_safety_review(p_review_id uuid,p_action_id uuid,p_decision text,p_reason text) returns jsonb language plpgsql security definer set search_path='' as $fn$
declare access jsonb:=marketplace_private.admin_console_access(); actor uuid:=auth.uid(); row marketplace_private.content_safety_manual_reviews; prior marketplace_private.content_safety_manual_review_actions; reason_text text:=btrim(coalesce(p_reason,''));
begin
 if actor is null or not coalesce((access->>'reports')::boolean,false) then raise exception 'Administrator permission required.' using errcode='42501'; end if;
 if p_review_id is null or p_action_id is null or p_decision is null or p_decision not in ('approve','reject') or char_length(reason_text) not between 1 and 1000 then raise exception 'Invalid content safety decision.' using errcode='23514'; end if;
 perform pg_advisory_xact_lock(hashtextextended('content-safety-manual:'||p_action_id::text,0));
 select * into prior from marketplace_private.content_safety_manual_review_actions where action_id=p_action_id;
 if found then
   if prior.review_id<>p_review_id or prior.actor_id<>actor or prior.decision<>p_decision or prior.reason<>reason_text then raise exception 'Content safety decision conflict.' using errcode='23505'; end if;
   select * into row from marketplace_private.content_safety_manual_reviews where id=p_review_id;
   return jsonb_build_object('id',row.id,'state',row.state,'ownerId',row.owner_id,'surface',row.surface,'subjectKey',row.subject_key,'digest',row.digest);
 end if;
 select * into row from marketplace_private.content_safety_manual_reviews where id=p_review_id and state='pending' and expires_at>clock_timestamp() for update;
 if not found then raise exception 'Content safety review is unavailable.' using errcode='23505'; end if;
 insert into marketplace_private.content_safety_manual_review_actions(action_id,review_id,actor_id,decision,reason) values(p_action_id,row.id,actor,p_decision,reason_text);
 update marketplace_private.content_safety_manual_reviews set state=case when p_decision='approve' then 'approved' else 'rejected' end,decided_at=clock_timestamp(),decided_by=actor,decision_reason=reason_text where id=row.id returning * into row;
 return jsonb_build_object('id',row.id,'state',row.state,'ownerId',row.owner_id,'surface',row.surface,'subjectKey',row.subject_key,'digest',row.digest);
end;$fn$;

create function public.marketplace_admin_content_safety_audit(p_limit integer,p_cursor_at timestamptz,p_cursor_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare access jsonb:=marketplace_private.admin_console_access(); result jsonb;
begin
 if not coalesce((access->>'audit')::boolean,false) then raise exception 'Audit permission required.' using errcode='42501'; end if;
 if p_limit is null or p_limit not between 1 and 50 or (p_cursor_at is null)<>(p_cursor_id is null) or (p_cursor_at is not null and not isfinite(p_cursor_at)) then raise exception 'Invalid content safety audit request.' using errcode='23514'; end if;
 with candidates as (
   select a.action_id id,a.created_at at,a.actor_id "actorId",r.surface "targetKind",case when r.signup_ticket_hash is null then r.subject_key else 'signup' end target,case when a.decision='approve' then 'approved' else 'rejected' end action,a.reason note
   from marketplace_private.content_safety_manual_review_actions a join marketplace_private.content_safety_manual_reviews r on r.id=a.review_id
   where p_cursor_at is null or (a.created_at,a.action_id)<(p_cursor_at,p_cursor_id)
   order by a.created_at desc,a.action_id desc limit p_limit+1
 ), numbered as (select c.*,row_number() over(order by at desc,id desc) rn from candidates)
 select jsonb_build_object('access',access,'rows',coalesce(jsonb_agg(to_jsonb(n)-'rn' order by rn) filter(where rn<=p_limit),'[]'::jsonb),'next',case when count(*)>p_limit then (select jsonb_build_object('at',at,'id',id) from numbered where rn=p_limit) else null end) into result from numbered;
 return result;
end;$fn$;
revoke all on function public.marketplace_admin_content_safety_reviews(text,integer,timestamptz,uuid),public.marketplace_admin_decide_content_safety_review(uuid,uuid,text,text),public.marketplace_admin_content_safety_audit(integer,timestamptz,uuid) from public,anon,authenticated,service_role,uu_admin_operator;
grant execute on function public.marketplace_admin_content_safety_reviews(text,integer,timestamptz,uuid),public.marketplace_admin_decide_content_safety_review(uuid,uuid,text,text),public.marketplace_admin_content_safety_audit(integer,timestamptz,uuid) to uu_admin_operator;
notify pgrst,'reload schema';
commit;
