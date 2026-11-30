
-- Shop-only conversations are deliberately distinct from Listing conversations.
-- Existing Listing rows retain their original identity and all Order/Offer semantics.
begin;

do $$
begin
  if to_regclass('public.conversations') is null
    or to_regclass('public.shops') is null
    or to_regprocedure('marketplace_private.is_verified_user()') is null
    or to_regprocedure('marketplace_private.protect_conversation_identity()') is null then
    raise exception 'Shop conversation prerequisites are missing.' using errcode = '55000';
  end if;
end;
$$;

alter table public.conversations
  add column subject_kind text not null default 'listing',
  add column shop_id uuid references public.shops(id) on delete restrict,
  add column shop_username_snapshot text;

alter table public.conversations
  add constraint conversations_subject_kind_check
    check (subject_kind in ('listing', 'shop')),
  add constraint conversations_subject_shape_check check (
    (
      subject_kind = 'listing'
      and listing_origin_id is not null
      and listing_title_snapshot is not null
      and listing_price_cents_snapshot is not null
      and listing_currency_snapshot is not null
      and listing_category_snapshot is not null
      and shop_id is null
      and shop_username_snapshot is null
    )
    or (
      subject_kind = 'shop'
      and shop_id is not null
      and shop_name_snapshot is not null
      and marketplace_private.shop_profile_text_length(shop_name_snapshot) between 1 and 40
      and shop_username_snapshot ~ '^[A-Za-z0-9_]{3,20}$'
      and listing_origin_id is null
      and listing_id is null
      and listing_title_snapshot is null
      and listing_price_cents_snapshot is null
      and listing_currency_snapshot is null
      and listing_category_snapshot is null
      and listing_channel_snapshot is null
    )
  );

-- Shop subjects have no Listing snapshot. The old Listing constraint and RPCs
-- remain valid because all pre-existing and new Listing rows keep non-NULL data.
alter table public.conversations
  alter column listing_origin_id drop not null,
  alter column listing_title_snapshot drop not null,
  alter column listing_price_cents_snapshot drop not null,
  alter column listing_currency_snapshot drop not null,
  alter column listing_category_snapshot drop not null;

create unique index conversations_shop_identity
  on public.conversations (shop_id, buyer_id, seller_id)
  where subject_kind = 'shop';

create index conversations_shop_subject
  on public.conversations (shop_id, activity_at desc, id asc)
  where subject_kind = 'shop';

create or replace function marketplace_private.protect_conversation_identity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  source public.listings;
  source_shop public.shops;
  source_profile public.profiles;
begin
  if tg_op = 'INSERT' and new.subject_kind = 'shop' then
    if auth.uid() is null
      or not coalesce(marketplace_private.is_verified_user(), false)
      or new.buyer_id is distinct from auth.uid()
      or new.shop_id is null
      or new.seller_id is null then
      raise exception 'Verified buyer and Shop participants required.' using errcode = '42501';
    end if;

    select s.owner_id, s.name, p.username
      into source_shop.owner_id, source_shop.name, source_profile.username
      from public.shops s
      join public.profiles p on p.id = s.owner_id
      where s.id = new.shop_id
      for share of s, p;
    if not found
      or source_shop.owner_id is distinct from new.seller_id
      or source_shop.owner_id = auth.uid()
      or marketplace_private.public_shop_eligibility(source_shop.owner_id) is null
      or source_profile.username is null then
      raise exception 'Only another publicly available Shop can be contacted.' using errcode = '23514';
    end if;

    new.listing_origin_id := null;
    new.listing_id := null;
    new.listing_title_snapshot := null;
    new.listing_price_cents_snapshot := null;
    new.listing_currency_snapshot := null;
    new.listing_category_snapshot := null;
    new.listing_channel_snapshot := null;
    new.shop_name_snapshot := source_shop.name;
    new.shop_username_snapshot := source_profile.username;
    new.created_at := clock_timestamp();
    new.updated_at := now();
    new.last_message_at := null;
    new.last_message_sequence := 0;
    new.buyer_last_read_sequence := 0;
    new.seller_last_read_sequence := 0;
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.subject_kind is distinct from 'listing'
      or auth.uid() is null
      or not coalesce(marketplace_private.is_verified_user(), false)
      or new.buyer_id is distinct from auth.uid()
      or new.seller_id is null
      or new.listing_id is null
      or new.listing_origin_id is distinct from new.listing_id then
      raise exception 'Verified buyer and real listing participants required.' using errcode = '42501';
    end if;
    select * into source from public.listings l where l.id = new.listing_id for share;
    if not found
      or source.published_at is null
      or source.status <> 'available'
      or source.archived_at is not null
      or source.seller_id is distinct from new.seller_id
      or new.buyer_id = source.seller_id then
      raise exception 'Only another seller''s published available listing can start a conversation.' using errcode = '23514';
    end if;
    new.listing_title_snapshot := source.title;
    new.listing_price_cents_snapshot := source.price_cents;
    new.listing_currency_snapshot := source.currency;
    new.listing_category_snapshot := source.category;
    new.listing_channel_snapshot := source.listing_channel;
    new.shop_name_snapshot := null;
    if source.listing_channel = 'shop' then
      select name into new.shop_name_snapshot from public.shops where owner_id = source.seller_id for share;
      if not found or marketplace_private.shop_profile_text_length(new.shop_name_snapshot) not between 1 and 40 then
        raise exception 'Shop profile required for Shop Listing conversation.' using errcode = '23514';
      end if;
    end if;
    new.created_at := clock_timestamp();
    new.updated_at := now();
    new.last_message_at := null;
    new.last_message_sequence := 0;
    new.buyer_last_read_sequence := 0;
    new.seller_last_read_sequence := 0;
    return new;
  end if;

  if row(
    new.id, new.subject_kind, new.shop_id, new.shop_username_snapshot,
    new.listing_origin_id, new.created_at, new.listing_title_snapshot,
    new.listing_price_cents_snapshot, new.listing_currency_snapshot,
    new.listing_category_snapshot, new.listing_channel_snapshot, new.shop_name_snapshot
  ) is distinct from row(
    old.id, old.subject_kind, old.shop_id, old.shop_username_snapshot,
    old.listing_origin_id, old.created_at, old.listing_title_snapshot,
    old.listing_price_cents_snapshot, old.listing_currency_snapshot,
    old.listing_category_snapshot, old.listing_channel_snapshot, old.shop_name_snapshot
  ) then
    raise exception 'Conversation identity and subject snapshot are immutable.' using errcode = '23514';
  end if;
  if new.listing_id is distinct from old.listing_id and not (
    old.subject_kind = 'listing'
    and new.listing_id is null
    and not exists (select 1 from public.listings l where l.id = old.listing_id)
  ) then
    raise exception 'The live listing reference cannot be reassigned.' using errcode = '23514';
  end if;
  if new.buyer_id is distinct from old.buyer_id and not (
    new.buyer_id is null
    and not exists (select 1 from public.profiles p where p.id = old.buyer_id)
  ) then
    raise exception 'The buyer cannot be reassigned.' using errcode = '23514';
  end if;
  if new.seller_id is distinct from old.seller_id and not (
    new.seller_id is null
    and not exists (select 1 from public.profiles p where p.id = old.seller_id)
  ) then
    raise exception 'The seller cannot be reassigned.' using errcode = '23514';
  end if;
  if new.buyer_last_read_sequence < old.buyer_last_read_sequence
    or new.seller_last_read_sequence < old.seller_last_read_sequence then
    raise exception 'Read watermarks cannot move backwards.' using errcode = '23514';
  end if;
  return new;
end;
$$;

create or replace function public.marketplace_find_or_create_shop_conversation(p_shop_id uuid)
returns public.conversations
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  source public.shops;
  target public.conversations;
begin
  if actor is null or not coalesce(marketplace_private.is_verified_user(), false) then
    raise exception 'Verified account required.' using errcode = '42501';
  end if;
  select * into source from public.shops s where s.id = p_shop_id for share;
  if not found or source.owner_id = actor
    or marketplace_private.public_shop_eligibility(source.owner_id) is null then
    raise exception 'Another publicly available Shop is required.' using errcode = '23514';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(source.id::text || ':' || actor::text, 0));
  select * into target from public.conversations c
    where c.subject_kind = 'shop'
      and c.shop_id = source.id
      and c.buyer_id = actor
      and c.seller_id = source.owner_id;
  if found then return target; end if;

  insert into public.conversations(subject_kind, shop_id, buyer_id, seller_id)
  values ('shop', source.id, actor, source.owner_id)
  returning * into target;
  return target;
end;
$$;

revoke all on function public.marketplace_find_or_create_shop_conversation(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.marketplace_find_or_create_shop_conversation(uuid)
  to authenticated;

commit;
