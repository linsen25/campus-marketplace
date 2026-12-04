-- Content Safety review/reply write authority.
-- Deploy application code containing contract detection before this migration.
-- This migration is atomic: when the status RPC exists, the receipts and
-- write-boundary guards exist too.  Direct authenticated RPC calls cannot
-- manufacture a receipt because only service_role may record it.

create table marketplace_private.content_safety_text_receipts (
  owner_id uuid not null,
  surface text not null check (surface in ('listing_text','shop_text','profile_text','review_text','review_reply')),
  subject_key text not null check (octet_length(subject_key) between 1 and 200),
  digest text not null check (digest ~ '^[0-9a-f]{64}$'),
  policy_version text not null,
  decision text not null check (decision in ('allow','review','reject','unavailable')),
  checked_at timestamptz not null,
  expires_at timestamptz not null,
  primary key (owner_id, surface, subject_key, digest, policy_version),
  check (expires_at > checked_at and expires_at <= checked_at + interval '15 minutes')
);
alter table marketplace_private.content_safety_text_receipts enable row level security;
revoke all on marketplace_private.content_safety_text_receipts from public, anon, authenticated, service_role;

create function public.marketplace_review_content_safety_status()
returns boolean language sql stable security definer set search_path='' as $$ select true $$;
revoke all on function public.marketplace_review_content_safety_status() from public,anon,authenticated,service_role;
grant execute on function public.marketplace_review_content_safety_status() to authenticated;

create function public.marketplace_record_content_safety_text(
  p_owner_id uuid, p_surface text, p_subject_key text, p_digest text,
  p_policy_version text, p_decision text, p_checked_at timestamptz, p_expires_at timestamptz
) returns void language plpgsql security definer set search_path='' as $$
declare v_now timestamptz := clock_timestamp();
begin
  if p_owner_id is null or p_surface is null or p_surface not in ('listing_text','shop_text','profile_text','review_text','review_reply')
     or p_subject_key is null or octet_length(p_subject_key) not between 1 and 200
     or p_digest is null or p_digest !~ '^[0-9a-f]{64}$'
     or p_policy_version is distinct from 'uu-public-content-draft-1'
     or p_decision is null or p_decision not in ('allow','review','reject','unavailable')
     or p_checked_at is null or p_expires_at is null
     or not isfinite(p_checked_at) or not isfinite(p_expires_at)
     or p_checked_at > v_now + interval '5 seconds'
     or p_expires_at <= greatest(p_checked_at, v_now)
     or p_expires_at > p_checked_at + interval '15 minutes' then
    raise exception 'Invalid content safety decision.' using errcode = '23514';
  end if;
  insert into marketplace_private.content_safety_text_receipts as r
    (owner_id,surface,subject_key,digest,policy_version,decision,checked_at,expires_at)
  values (p_owner_id,p_surface,p_subject_key,p_digest,p_policy_version,p_decision,p_checked_at,p_expires_at)
  on conflict (owner_id,surface,subject_key,digest,policy_version) do update
    set decision=excluded.decision,checked_at=excluded.checked_at,expires_at=excluded.expires_at
    where excluded.checked_at > r.checked_at
       or (excluded.checked_at = r.checked_at and r.decision='allow' and excluded.decision<>'allow');
end; $$;
revoke all on function public.marketplace_record_content_safety_text(uuid,text,text,text,text,text,timestamptz,timestamptz) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_record_content_safety_text(uuid,text,text,text,text,text,timestamptz,timestamptz) to service_role;

create function marketplace_private.require_content_safety_text(
  p_owner_id uuid, p_surface text, p_subject_key text, p_actual_text text
) returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_actual_text is null or octet_length(p_actual_text) not between 1 and 32768 then
    raise exception 'Content safety approval is required.' using errcode='23514';
  end if;
  perform 1 from marketplace_private.content_safety_text_receipts r
    where r.owner_id=p_owner_id and r.surface=p_surface and r.subject_key=p_subject_key
      and r.digest=encode(sha256(convert_to(p_actual_text,'UTF8')),'hex')
      and r.policy_version='uu-public-content-draft-1' and r.decision='allow'
      and r.expires_at > clock_timestamp() for share;
  if not found then raise exception 'Content safety approval is required.' using errcode='23514'; end if;
end; $$;
revoke all on function marketplace_private.require_content_safety_text(uuid,text,text,text) from public,anon,authenticated,service_role;

create function marketplace_private.review_content_tags_allowed(p_subject text,p_rating integer,p_mode text,p_tags jsonb)
returns boolean language sql immutable set search_path='' as $$
 select case when p_tags is null or jsonb_typeof(p_tags) is distinct from 'array' or p_rating is null or p_rating not between 1 and 10 then false else exists (
   select 1 from (values
    ('resale_seller',1,'on_campus',array['Slow Response','Poor Communication','Unfriendly','Unreliable','Difficult Interaction','Late Arrival','Difficult Meetup']::text[]),('resale_seller',1,'delivery',array['Slow Response','Poor Communication','Unfriendly','Unreliable','Difficult Interaction','Slow Delivery','Poor Delivery Service']::text[]),('resale_seller',1,'unknown',array['Slow Response','Poor Communication','Unfriendly','Unreliable','Difficult Interaction']::text[]),
    ('resale_seller',5,'on_campus',array['As Expected','Fair Experience','Decent Communication','Room for Improvement','Acceptable Meetup']::text[]),('resale_seller',5,'delivery',array['As Expected','Fair Experience','Decent Communication','Room for Improvement','Reasonable Delivery Time']::text[]),('resale_seller',5,'unknown',array['As Expected','Fair Experience','Decent Communication','Room for Improvement']::text[]),
    ('resale_seller',8,'on_campus',array['Friendly','Fast Response','Great Communication','Helpful','Reliable','Great Experience','On Time','Smooth Handoff']::text[]),('resale_seller',8,'delivery',array['Friendly','Fast Response','Great Communication','Helpful','Reliable','Great Experience','Fast Delivery','Careful Delivery']::text[]),('resale_seller',8,'unknown',array['Friendly','Fast Response','Great Communication','Helpful','Reliable','Great Experience']::text[]),
    ('shop',1,'on_campus',array['Slow Response','Poor Communication','Unfriendly','Unreliable','Poor Service','Late Arrival','Difficult Meetup']::text[]),('shop',1,'delivery',array['Slow Response','Poor Communication','Unfriendly','Unreliable','Poor Service','Slow Delivery','Poor Delivery Service']::text[]),('shop',1,'unknown',array['Slow Response','Poor Communication','Unfriendly','Unreliable','Poor Service']::text[]),
    ('shop',5,'on_campus',array['As Expected','Fair Service','Decent Communication','Room for Improvement','Acceptable Meetup']::text[]),('shop',5,'delivery',array['As Expected','Fair Service','Decent Communication','Room for Improvement','Reasonable Delivery Time']::text[]),('shop',5,'unknown',array['As Expected','Fair Service','Decent Communication','Room for Improvement']::text[]),
    ('shop',8,'on_campus',array['Friendly','Fast Response','Great Communication','Helpful','Reliable','Great Service','On Time','Smooth Handoff']::text[]),('shop',8,'delivery',array['Friendly','Fast Response','Great Communication','Helpful','Reliable','Great Service','Fast Delivery','Careful Delivery']::text[]),('shop',8,'unknown',array['Friendly','Fast Response','Great Communication','Helpful','Reliable','Great Service']::text[]),
    ('shop_product',1,'on_campus',array['Poor Quality','Not as Described','Damaged','Overpriced','Poor Condition','Disappointing']::text[]),('shop_product',1,'delivery',array['Poor Quality','Not as Described','Damaged','Overpriced','Poor Condition','Disappointing']::text[]),('shop_product',1,'unknown',array['Poor Quality','Not as Described','Damaged','Overpriced','Poor Condition','Disappointing']::text[]),
    ('shop_product',5,'on_campus',array['Fair Price','Acceptable Quality','As Expected','Decent Condition']::text[]),('shop_product',5,'delivery',array['Fair Price','Acceptable Quality','As Expected','Decent Condition']::text[]),('shop_product',5,'unknown',array['Fair Price','Acceptable Quality','As Expected','Decent Condition']::text[]),
    ('shop_product',8,'on_campus',array['Great Quality','Great Value','As Described','Excellent Condition','Worth Buying','Would Recommend']::text[]),('shop_product',8,'delivery',array['Great Quality','Great Value','As Described','Excellent Condition','Worth Buying','Would Recommend']::text[]),('shop_product',8,'unknown',array['Great Quality','Great Value','As Described','Excellent Condition','Worth Buying','Would Recommend']::text[]),
    ('resale_product',1,'on_campus',array['Poor Quality','Not as Described','Damaged','Overpriced','Poor Condition','Disappointing']::text[]),('resale_product',1,'delivery',array['Poor Quality','Not as Described','Damaged','Overpriced','Poor Condition','Disappointing']::text[]),('resale_product',1,'unknown',array['Poor Quality','Not as Described','Damaged','Overpriced','Poor Condition','Disappointing']::text[]),
    ('resale_product',5,'on_campus',array['Fair Price','Acceptable Quality','As Expected','Decent Condition']::text[]),('resale_product',5,'delivery',array['Fair Price','Acceptable Quality','As Expected','Decent Condition']::text[]),('resale_product',5,'unknown',array['Fair Price','Acceptable Quality','As Expected','Decent Condition']::text[]),
    ('resale_product',8,'on_campus',array['Great Quality','Great Value','As Described','Excellent Condition','Worth Buying','Would Recommend']::text[]),('resale_product',8,'delivery',array['Great Quality','Great Value','As Described','Excellent Condition','Worth Buying','Would Recommend']::text[]),('resale_product',8,'unknown',array['Great Quality','Great Value','As Described','Excellent Condition','Worth Buying','Would Recommend']::text[])
   ) v(subject,band,mode,tags) where v.subject=p_subject and v.band=case when p_rating<=4 then 1 when p_rating<=7 then 5 else 8 end and v.mode=case when p_mode in ('on_campus','delivery') then p_mode else 'unknown' end and jsonb_array_length(p_tags)<=8 and (select count(distinct x) from jsonb_array_elements(p_tags) x)=jsonb_array_length(p_tags) and not exists(select 1 from jsonb_array_elements(p_tags) x where jsonb_typeof(x)<>'string' or not ((x #>> '{}')=any(v.tags)))
 ) end;
$$;
revoke all on function marketplace_private.review_content_tags_allowed(text,integer,text,jsonb) from public,anon,authenticated,service_role;

create function public.marketplace_review_content_preflight(p_order_id uuid,p_subject_type text,p_rating_units integer,p_comment text,p_quick_tags jsonb,p_action_id uuid)
returns text language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); prior marketplace_private.review_commands; eligibility jsonb; mode text; comment_text text:=nullif(btrim(coalesce(p_comment,'')),'');
begin
 if actor is null or not coalesce(marketplace_private.is_verified_user(),false) then raise exception 'Verified account required.' using errcode='42501'; end if;
 if p_order_id is null or p_action_id is null or p_subject_type is null or p_subject_type not in ('resale_seller','shop','resale_product','shop_product') or p_rating_units is null or p_rating_units not between 1 and 10 or char_length(coalesce(comment_text,''))>200 then raise exception 'Invalid review.' using errcode='23514'; end if;
 select * into prior from marketplace_private.review_commands where actor_id=actor and action_id=p_action_id;
 if found then if prior.order_id is distinct from p_order_id or prior.subject_type is distinct from p_subject_type or prior.rating_units is distinct from p_rating_units or prior.comment is distinct from comment_text or prior.quick_tags is distinct from p_quick_tags then raise exception 'Review command conflict.' using errcode='23505'; end if; return 'existing'; end if;
 select terms_snapshot->'terms'->>'fulfillment' into mode from public.orders where id=p_order_id and buyer_id=actor;
 if not found then raise exception 'Review not permitted.' using errcode='42501'; end if;
 eligibility:=marketplace_private.review_eligibility_payload(p_order_id,p_subject_type,actor);
 if not coalesce((eligibility->>'eligible')::boolean,false) then raise exception 'Review not eligible.' using errcode='23514'; end if;
 if not marketplace_private.review_content_tags_allowed(p_subject_type,p_rating_units,mode,p_quick_tags) then raise exception 'Invalid review tags.' using errcode='23514'; end if;
 return 'new';
end; $$;
revoke all on function public.marketplace_review_content_preflight(uuid,text,integer,text,jsonb,uuid) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_review_content_preflight(uuid,text,integer,text,jsonb,uuid) to authenticated;

create function public.marketplace_review_reply_content_preflight(p_review_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); r marketplace_private.reviews;
begin
 if actor is null or not coalesce(marketplace_private.is_verified_user(),false) then raise exception 'Verified account required.' using errcode='42501'; end if;
 select * into r from marketplace_private.reviews where id=p_review_id;
 if not found or not coalesce(marketplace_private.review_reply_allowed(r,actor),false) then raise exception 'Reply not permitted.' using errcode='42501'; end if;
 if exists(select 1 from marketplace_private.review_replies where review_id=p_review_id) then raise exception 'Reply already submitted.' using errcode='23505'; end if;
 return true;
end; $$;
revoke all on function public.marketplace_review_reply_content_preflight(uuid) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_review_reply_content_preflight(uuid) to authenticated;

create function marketplace_private.guard_review_content_safety() returns trigger language plpgsql security definer set search_path='' as $$
declare mode text;
begin
 if tg_op='UPDATE' and (new.order_id,new.buyer_id,new.subject_type,new.rating_units,new.quick_tags,new.comment) is not distinct from (old.order_id,old.buyer_id,old.subject_type,old.rating_units,old.quick_tags,old.comment) then return new; end if;
 select terms_snapshot->'terms'->>'fulfillment' into mode from public.orders where id=new.order_id and buyer_id=new.buyer_id;
 if not found then raise exception 'Review not permitted.' using errcode='42501'; end if;
 if not marketplace_private.review_content_tags_allowed(new.subject_type,new.rating_units,mode,new.quick_tags) then raise exception 'Invalid review tags.' using errcode='23514'; end if;
 if new.comment is not null and new.comment<>'' then perform marketplace_private.require_content_safety_text(new.buyer_id,'review_text',new.order_id::text||':'||new.subject_type,new.comment); end if;
 return new;
end; $$;
revoke all on function marketplace_private.guard_review_content_safety() from public,anon,authenticated,service_role;
create trigger uu_review_content_safety before insert or update on marketplace_private.reviews for each row execute function marketplace_private.guard_review_content_safety();

create function marketplace_private.guard_review_reply_content_safety() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' and (new.review_id,new.seller_id,new.reply) is not distinct from (old.review_id,old.seller_id,old.reply) then return new; end if;
 perform marketplace_private.require_content_safety_text(new.seller_id,'review_reply',new.review_id::text,new.reply);
 return new;
end; $$;
revoke all on function marketplace_private.guard_review_reply_content_safety() from public,anon,authenticated,service_role;
create trigger uu_review_reply_content_safety before insert or update on marketplace_private.review_replies for each row execute function marketplace_private.guard_review_reply_content_safety();
