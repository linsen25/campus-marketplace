-- Private Offer prices are independent of the public Listing asking price.
-- Forward-only, guarded patch for the existing UU offer mutation function.
-- Preserves the existing function's signature, security model, permissions and
-- all other logic. This migration does not alter public.listings.
begin;

do $migration$
declare
  fn regprocedure := 'marketplace_private.mutate_offer_revision(text,uuid,jsonb,uuid,text,uuid,text)'::regprocedure;
  old_definition text;
  new_definition text;
  old_block text;
  expected_block text := $expected$
if (l.price_cents=0 and amount<>0)
    or (l.price_cents>0 and (amount<1 or amount>l.price_cents))
    or (amount=0 and (p_terms->>'fulfillment'<>'on_campus' or marketplace_private.payment_mode(p_terms)<>'external')) then
   raise exception 'Offer amount and payment terms do not match the Listing.' using errcode='23514';
  end if;$expected$;
  new_block text := $new$
if amount=0 and
     (p_terms->>'fulfillment'<>'on_campus'
       or marketplace_private.payment_mode(p_terms)<>'external') then
    raise exception 'CA$0.00 Offers require Meeting and an offline payment method.' using errcode='23514';
  end if;$new$;
  old_owner oid;
  old_security boolean;
  old_config text[];
  old_acl aclitem[];
  new_owner oid;
  new_security boolean;
  new_config text[];
  new_acl aclitem[];
begin
  select pg_get_functiondef(p.oid), p.proowner, p.prosecdef, p.proconfig, p.proacl
    into old_definition, old_owner, old_security, old_config, old_acl
    from pg_proc p where p.oid=fn::oid;

  if old_definition is null or
     (length(old_definition)-length(replace(old_definition,'if (l.price_cents=0 and amount<>0)','')))
        <> length('if (l.price_cents=0 and amount<>0)') then
    raise exception 'Offer price guard missing or duplicated. Review remote function before applying.'
      using errcode='P0001';
  end if;

  -- Ignore formatting differences, but require the exact old price predicates.
  if strpos(regexp_replace(old_definition, '[[:space:]]+', ' ', 'g'),
      regexp_replace(btrim(expected_block), '[[:space:]]+', ' ', 'g'))=0 then
    raise exception 'Offer price guard differs from reviewed version. No changes applied.'
      using errcode='P0001';
  end if;

  -- Identify the complete original guard in the actual function, leaving every
  -- other statement intact (including auth, locks, idempotency, Counter/Revise).
  old_block := substring(
    old_definition from
      strpos(old_definition, 'if (l.price_cents=0 and amount<>0)')
    for
      strpos(
        substring(old_definition from strpos(old_definition, 'if (l.price_cents=0 and amount<>0)')),
        'end if;'
      ) + length('end if;') - 1
  );
  -- The entire expected guard has already been verified above against the
  -- database function. Confirm the selected source span includes its terminator.
  if old_block is null or
     strpos(old_block, 'Offer amount and payment terms do not match the Listing.')=0
     or right(btrim(old_block), length('end if;')) <> 'end if;' then
    raise exception 'Unable to isolate reviewed price guard safely.' using errcode='P0001';
  end if;

  new_definition := replace(old_definition, old_block, new_block);
  if new_definition=old_definition then
    raise exception 'No patch applied.' using errcode='P0001';
  end if;
  execute new_definition;

  select p.proowner, p.prosecdef, p.proconfig, p.proacl
    into new_owner, new_security, new_config, new_acl
    from pg_proc p where p.oid=fn::oid;
  if new_owner is distinct from old_owner
     or new_security is distinct from old_security
     or new_config is distinct from old_config
     or new_acl is distinct from old_acl then
    raise exception 'Offer function security metadata changed unexpectedly.' using errcode='P0001';
  end if;
end;
$migration$;

commit;
