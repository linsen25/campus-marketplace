-- One-month Checkout is a payment domain, not a subscription domain.  It
-- deliberately has no subscription or invoice foreign key and may only be
-- populated by the service-only reconciliation boundary.
begin;

create table marketplace_private.shop_billing_payment_proofs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete restrict,
  billing_customer_id uuid not null references marketplace_private.shop_billing_customers(id) on delete restrict,
  checkout_command_owner_id uuid not null,
  checkout_command_action_id uuid not null,
  provider text not null default 'stripe' check (provider='stripe'),
  provider_account_id text not null check (provider_account_id ~ '^acct_[A-Za-z0-9]+$'),
  provider_customer_id text not null check (provider_customer_id ~ '^cus_[A-Za-z0-9]+$'),
  provider_checkout_session_id text not null check (provider_checkout_session_id ~ '^cs_(test_)?[A-Za-z0-9]+$'),
  provider_payment_intent_id text not null check (provider_payment_intent_id ~ '^pi_[A-Za-z0-9]+$'),
  provider_price_id text not null check (provider_price_id ~ '^price_[A-Za-z0-9]+$'),
  tier text not null check (tier in ('plus','pro')),
  currency text not null check (currency='CAD'),
  amount_paid_cents bigint not null check (amount_paid_cents > 0),
  paid_at timestamptz not null,
  service_period_start timestamptz not null,
  service_period_end timestamptz not null check (service_period_end > service_period_start),
  provider_event_version timestamptz not null,
  verified_at timestamptz not null default clock_timestamp(),
  unique(provider,provider_account_id,provider_payment_intent_id),
  unique(provider,provider_account_id,provider_checkout_session_id),
  foreign key(checkout_command_owner_id,checkout_command_action_id)
    references marketplace_private.shop_billing_checkout_commands(owner_id,action_id) on delete restrict
);

create table marketplace_private.shop_membership_one_month_provider_terms (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete restrict,
  payment_proof_id uuid not null unique references marketplace_private.shop_billing_payment_proofs(id) on delete restrict,
  billing_customer_id uuid not null references marketplace_private.shop_billing_customers(id) on delete restrict,
  provider_account_id text not null check (provider_account_id ~ '^acct_[A-Za-z0-9]+$'),
  provider_customer_id text not null check (provider_customer_id ~ '^cus_[A-Za-z0-9]+$'),
  provider_checkout_session_id text not null check (provider_checkout_session_id ~ '^cs_(test_)?[A-Za-z0-9]+$'),
  provider_payment_intent_id text not null check (provider_payment_intent_id ~ '^pi_[A-Za-z0-9]+$'),
  provider_price_id text not null check (provider_price_id ~ '^price_[A-Za-z0-9]+$'),
  tier text not null check (tier in ('plus','pro')),
  payment_confirmed_at timestamptz not null,
  service_period_start timestamptz not null,
  service_period_end timestamptz not null check (service_period_end > service_period_start),
  provider_event_version timestamptz not null,
  entitlement_revision bigint not null default 0 check (entitlement_revision >= 0),
  revoked_at timestamptz,
  revoke_reason text check (revoke_reason in ('refund','chargeback','dispute')),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  check ((revoked_at is null)=(revoke_reason is null))
);
alter table marketplace_private.shop_membership_one_month_provider_terms
  add constraint shop_one_month_provider_terms_no_overlap exclude using gist (
    owner_id with =, tstzrange(service_period_start,service_period_end,'[)') with &&
  ) where (revoked_at is null);

create table marketplace_private.shop_billing_payment_entitlement_applications (
  id uuid primary key default gen_random_uuid(),
  payment_proof_id uuid not null unique references marketplace_private.shop_billing_payment_proofs(id) on delete restrict,
  owner_id uuid not null references auth.users(id) on delete restrict,
  provider_term_id uuid not null unique references marketplace_private.shop_membership_one_month_provider_terms(id) on delete restrict,
  provider_account_id text not null check (provider_account_id ~ '^acct_[A-Za-z0-9]+$'),
  provider_event_version timestamptz not null,
  applied_at timestamptz not null default clock_timestamp()
);

create table marketplace_private.shop_billing_payment_reversal_links (
  id uuid primary key default gen_random_uuid(),
  payment_proof_id uuid not null references marketplace_private.shop_billing_payment_proofs(id) on delete restrict,
  provider_reversal_id text not null check (length(provider_reversal_id) between 3 and 255),
  kind text not null check (kind in ('refund','dispute','chargeback')),
  state text not null check (state in ('pending','full_refund','partial_refund','lost','won','reinstated','manual_review')),
  amount_cents bigint check (amount_cents is null or amount_cents >= 0),
  currency text check (currency is null or currency='CAD'),
  provider_event_version timestamptz not null,
  recorded_at timestamptz not null default clock_timestamp(),
  unique(payment_proof_id,provider_reversal_id)
);

alter table marketplace_private.shop_billing_payment_proofs enable row level security;
alter table marketplace_private.shop_membership_one_month_provider_terms enable row level security;
alter table marketplace_private.shop_billing_payment_entitlement_applications enable row level security;
alter table marketplace_private.shop_billing_payment_reversal_links enable row level security;
revoke all on marketplace_private.shop_billing_payment_proofs, marketplace_private.shop_membership_one_month_provider_terms,
  marketplace_private.shop_billing_payment_entitlement_applications, marketplace_private.shop_billing_payment_reversal_links
  from public, anon, authenticated, service_role;

create function marketplace_private.protect_shop_one_month_billing_history()
returns trigger language plpgsql set search_path='' as $$ begin
  raise exception 'One-month Billing history is immutable.' using errcode='42501';
end; $$;
create trigger shop_one_month_payment_proofs_immutable before update or delete on marketplace_private.shop_billing_payment_proofs for each row execute function marketplace_private.protect_shop_one_month_billing_history();
create trigger shop_one_month_payment_applications_immutable before update or delete on marketplace_private.shop_billing_payment_entitlement_applications for each row execute function marketplace_private.protect_shop_one_month_billing_history();
create trigger shop_one_month_payment_reversals_immutable before update or delete on marketplace_private.shop_billing_payment_reversal_links for each row execute function marketplace_private.protect_shop_one_month_billing_history();

create function marketplace_private.prevent_subscription_one_month_overlap()
returns trigger language plpgsql set search_path='' as $$ begin
  if exists(select 1 from marketplace_private.shop_membership_one_month_provider_terms t where t.owner_id=new.owner_id and t.revoked_at is null and tstzrange(t.service_period_start,t.service_period_end,'[)') && tstzrange(new.service_period_start,new.service_period_end,'[)')) then
    raise exception 'Provider coverage overlaps one-month payment coverage.' using errcode='23505';
  end if; return new;
end; $$;
create trigger shop_subscription_one_month_overlap
before insert or update on marketplace_private.shop_membership_provider_terms
for each row execute function marketplace_private.prevent_subscription_one_month_overlap();

create function marketplace_private.validate_shop_one_month_provider_term()
returns trigger language plpgsql set search_path='' as $$ declare p marketplace_private.shop_billing_payment_proofs; c marketplace_private.shop_billing_customers;
begin
  select * into p from marketplace_private.shop_billing_payment_proofs where id=new.payment_proof_id;
  select * into c from marketplace_private.shop_billing_customers where id=new.billing_customer_id;
  if p.id is null or c.id is null or p.owner_id<>new.owner_id or c.owner_id<>new.owner_id or p.billing_customer_id<>c.id
     or p.provider_account_id<>new.provider_account_id or p.provider_customer_id<>new.provider_customer_id
     or p.provider_checkout_session_id<>new.provider_checkout_session_id or p.provider_payment_intent_id<>new.provider_payment_intent_id
     or p.provider_price_id<>new.provider_price_id or p.tier<>new.tier or p.paid_at<>new.payment_confirmed_at
     or p.service_period_start<>new.service_period_start or p.service_period_end<>new.service_period_end or p.provider_event_version<>new.provider_event_version then
    raise exception 'One-month Provider Term must exactly match immutable Payment Proof.' using errcode='23514';
  end if;
  if exists(select 1 from marketplace_private.shop_membership_provider_terms t where t.owner_id=new.owner_id and t.revoked_at is null and tstzrange(t.service_period_start,t.service_period_end,'[)') && tstzrange(new.service_period_start,new.service_period_end,'[)')) then raise exception 'One-month payment coverage overlaps subscription coverage.' using errcode='23505'; end if;
  return new;
end; $$;
create trigger shop_one_month_provider_term_relationship before insert or update on marketplace_private.shop_membership_one_month_provider_terms for each row execute function marketplace_private.validate_shop_one_month_provider_term();

create function public.marketplace_shop_billing_reconcile_one_month_payment(
  p_owner uuid,p_action_id uuid,p_platform text,p_value jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare c marketplace_private.shop_billing_checkout_commands; b marketplace_private.shop_billing_customers; p marketplace_private.shop_billing_payment_proofs;
begin
  if auth.role() is distinct from 'service_role' or p_owner is null or p_action_id is null
     or p_platform !~ '^acct_[A-Za-z0-9]+$' or jsonb_typeof(p_value) is distinct from 'object'
     or exists(select 1 from jsonb_object_keys(p_value) k where k not in ('customerId','sessionId','paymentIntentId','priceId','tier','currency','amountPaidCents','paidAt','servicePeriodStart','servicePeriodEnd','providerVersion'))
     or p_value->>'customerId' !~ '^cus_[A-Za-z0-9]+$' or p_value->>'sessionId' !~ '^cs_(test_)?[A-Za-z0-9]+$'
     or p_value->>'paymentIntentId' !~ '^pi_[A-Za-z0-9]+$' or p_value->>'priceId' !~ '^price_[A-Za-z0-9]+$'
     or p_value->>'tier' not in ('plus','pro') or p_value->>'currency' <> 'CAD'
     or p_value->>'amountPaidCents' !~ '^[1-9][0-9]*$' or p_value->>'paidAt' is null or p_value->>'servicePeriodStart' is null or p_value->>'servicePeriodEnd' is null or p_value->>'providerVersion' is null then
    raise exception 'Invalid verified one-month payment.' using errcode='23514';
  end if;
  select * into c from marketplace_private.shop_billing_checkout_commands where owner_id=p_owner and action_id=p_action_id for update;
  if not found or c.provider_account_id<>p_platform or c.billing_term<>'one_month' or c.checkout_mode<>'payment'
     or c.provider_price_id<>p_value->>'priceId' or c.tier<>p_value->>'tier' or c.provider_checkout_session_id<>p_value->>'sessionId' or c.billing_customer_id is null then raise exception 'One-month Checkout binding mismatch.' using errcode='23514'; end if;
  select * into b from marketplace_private.shop_billing_customers where id=c.billing_customer_id for key share;
  if b.owner_id<>p_owner or b.provider_account_id<>p_platform or b.provider_customer_id<>p_value->>'customerId' then raise exception 'One-month Customer binding mismatch.' using errcode='23514'; end if;
  select * into p from marketplace_private.shop_billing_payment_proofs where provider='stripe' and provider_account_id=p_platform and provider_payment_intent_id=p_value->>'paymentIntentId' for update;
  if found then
    if p.owner_id<>p_owner or p.provider_checkout_session_id<>p_value->>'sessionId' or p.provider_price_id<>p_value->>'priceId' or p.tier<>p_value->>'tier' then raise exception 'Conflicting one-month Payment Proof replay.' using errcode='23505'; end if;
    return jsonb_build_object('paymentProofId',p.id,'outcome','already_verified');
  end if;
  if (p_value->>'servicePeriodEnd')::timestamptz <= (p_value->>'servicePeriodStart')::timestamptz then raise exception 'Invalid one-month service period.' using errcode='23514'; end if;
  insert into marketplace_private.shop_billing_payment_proofs(owner_id,billing_customer_id,checkout_command_owner_id,checkout_command_action_id,provider_account_id,provider_customer_id,provider_checkout_session_id,provider_payment_intent_id,provider_price_id,tier,currency,amount_paid_cents,paid_at,service_period_start,service_period_end,provider_event_version)
  values(p_owner,b.id,p_owner,p_action_id,p_platform,p_value->>'customerId',p_value->>'sessionId',p_value->>'paymentIntentId',p_value->>'priceId',p_value->>'tier','CAD',(p_value->>'amountPaidCents')::bigint,(p_value->>'paidAt')::timestamptz,(p_value->>'servicePeriodStart')::timestamptz,(p_value->>'servicePeriodEnd')::timestamptz,(p_value->>'providerVersion')::timestamptz) returning * into p;
  return jsonb_build_object('paymentProofId',p.id,'outcome','verified');
end; $$;

alter function marketplace_private.shop_provider_entitlements(uuid,timestamptz)
  rename to shop_subscription_provider_entitlements;
create function marketplace_private.shop_provider_entitlements(p_owner uuid,p_at timestamptz)
returns jsonb language plpgsql stable set search_path='' as $$ declare s jsonb; o marketplace_private.shop_membership_one_month_provider_terms;
begin
  s:=null;
  select * into o from marketplace_private.shop_membership_one_month_provider_terms t where t.owner_id=p_owner and t.revoked_at is null and t.service_period_start<=p_at and t.service_period_end>p_at order by t.service_period_start desc limit 1;
  if found then return jsonb_build_object('status','active','effectiveTier',o.tier,'currentTermStart',o.service_period_start,'currentTermEnd',o.service_period_end,'graceEndsAt',null,'nextBoundaryAt',o.service_period_end,'purchaseMode','one_month','providerBacked',true,'providerTermId',o.id,'providerSubscriptionStatus',null,'providerRevision',o.entitlement_revision); end if;
  select marketplace_private.shop_subscription_provider_entitlements(p_owner,p_at) into s; return s;
end; $$;

-- The previous wrapper retains the old function OID after it is renamed above;
-- recreate it so public membership evaluation resolves the unified projection.
create or replace function marketplace_private.shop_entitlements(p_owner uuid, p_at timestamptz)
returns jsonb language plpgsql stable set search_path='' as $$
declare v_legacy jsonb; v_provider jsonb; v_shop_exists boolean;
begin
  v_legacy := marketplace_private.shop_legacy_entitlements(p_owner, p_at);
  v_provider := marketplace_private.shop_provider_entitlements(p_owner, p_at);
  if v_provider is null then return v_legacy; end if;
  select exists(select 1 from public.shops where owner_id = p_owner) into v_shop_exists;
  return jsonb_build_object('evaluatedAt',p_at,'revision',coalesce((v_legacy->>'revision')::bigint,0),
    'status',case when v_shop_exists then v_provider->>'status' else null end,
    'reason',case when not v_shop_exists then 'no_shop' when v_provider->>'status'='suspended' then 'provider_coverage_ended' else null end,
    'effectiveTier',case when v_shop_exists then v_provider->>'effectiveTier' else null end,
    'currentTermStart',v_provider->'currentTermStart','currentTermEnd',v_provider->'currentTermEnd',
    'graceEndsAt',v_provider->'graceEndsAt','nextBoundaryAt',v_provider->'nextBoundaryAt',
    'trialClaimed',v_legacy->'trialClaimed','trialEligible',false,
    'maxActiveProducts',case when not v_shop_exists or v_provider->>'status'='suspended' then 0 when v_provider->>'effectiveTier'='pro' then 100 else 40 end,
    'canOperateShop',v_shop_exists and v_provider->>'status'<>'suspended',
    'canUseShopAnalytics',v_shop_exists and v_provider->>'status'<>'suspended',
    'proPromotionEligible',v_shop_exists and v_provider->>'status'<>'suspended' and v_provider->>'effectiveTier'='pro',
    'accessCycleId',null,'scheduledTier',null,'scheduledAt',null,'purchaseMode',v_provider->'purchaseMode',
    'providerBacked',true,'providerTermId',v_provider->'providerTermId','providerSubscriptionStatus',v_provider->'providerSubscriptionStatus','providerRevision',v_provider->'providerRevision');
end; $$;

create function public.marketplace_shop_billing_apply_one_month_payment_proof(p_payment_proof_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$ declare p marketplace_private.shop_billing_payment_proofs; t marketplace_private.shop_membership_one_month_provider_terms; m marketplace_private.shop_memberships;
begin
  if auth.role() is distinct from 'service_role' or p_payment_proof_id is null then raise exception 'Trusted Billing entitlement adapter required.' using errcode='42501'; end if;
  select * into p from marketplace_private.shop_billing_payment_proofs where id=p_payment_proof_id for update; if not found then raise exception 'Immutable verified Payment Proof required.' using errcode='23514'; end if;
  select * into t from marketplace_private.shop_membership_one_month_provider_terms where payment_proof_id=p.id for update; if found then return jsonb_build_object('outcome','already_applied','providerTermId',t.id,'ownerId',t.owner_id); end if;
  insert into marketplace_private.shop_memberships(owner_id) values(p.owner_id) on conflict do nothing; select * into m from marketplace_private.shop_memberships where owner_id=p.owner_id for update;
  if exists(select 1 from marketplace_private.shop_membership_provider_terms t where t.owner_id=p.owner_id and t.revoked_at is null and tstzrange(t.service_period_start,t.service_period_end,'[)') && tstzrange(p.service_period_start,p.service_period_end,'[)')) then raise exception 'Provider coverage overlap.' using errcode='23505'; end if;
  insert into marketplace_private.shop_membership_one_month_provider_terms(owner_id,payment_proof_id,billing_customer_id,provider_account_id,provider_customer_id,provider_checkout_session_id,provider_payment_intent_id,provider_price_id,tier,payment_confirmed_at,service_period_start,service_period_end,provider_event_version) values(p.owner_id,p.id,p.billing_customer_id,p.provider_account_id,p.provider_customer_id,p.provider_checkout_session_id,p.provider_payment_intent_id,p.provider_price_id,p.tier,p.paid_at,p.service_period_start,p.service_period_end,p.provider_event_version) returning * into t;
  insert into marketplace_private.shop_billing_payment_entitlement_applications(payment_proof_id,owner_id,provider_term_id,provider_account_id,provider_event_version) values(p.id,p.owner_id,t.id,p.provider_account_id,p.provider_event_version);
  update marketplace_private.shop_memberships set revision=revision+1 where owner_id=p.owner_id;
  return jsonb_build_object('outcome','applied','providerTermId',t.id,'ownerId',t.owner_id);
end; $$;
revoke all on function public.marketplace_shop_billing_apply_one_month_payment_proof(uuid) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_shop_billing_apply_one_month_payment_proof(uuid) to service_role;
revoke all on function public.marketplace_shop_billing_reconcile_one_month_payment(uuid,uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.marketplace_shop_billing_reconcile_one_month_payment(uuid,uuid,text,jsonb) to service_role;

commit;
