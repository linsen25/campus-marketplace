-- UU: canonical external + payment_method Interac, preserving legacy mode.
-- No order, receipt, profile, payment, or RLS data is changed.
-- All seven reviewed function definitions must match before any replacement.
begin;
set local search_path = public, pg_catalog;
do $migration$
declare
  item record;
  target oid;
  original text;
  rewritten text;
  metadata jsonb;
  ids oid[] := array[]::oid[];
  definitions text[] := array[]::text[];
  baseline jsonb[] := array[]::jsonb[];
  trigger_before jsonb;
  trigger_after jsonb;
  i integer;
begin
  -- Verify the exact completion protection remains enabled.
  select to_jsonb(t) into strict trigger_before from pg_catalog.pg_trigger t
  where t.tgrelid='public.orders'::regclass and t.tgname='orders_interac_receipt_before_completion'
    and t.tgenabled='O' and t.tgfoid='marketplace_private.guard_interac_completion()'::regprocedure;
  if exists (select 1 from pg_catalog.pg_class c where c.oid in ('public.orders'::regclass,'marketplace_private.interac_payment_confirmations'::regclass,'marketplace_private.interac_receiving_emails'::regclass) and not c.relrowsecurity) then
    raise exception 'Interac RLS baseline drifted';
  end if;
  -- The same normalized predicate is used for all read, write and guard paths.
  for item in select * from (values
    ('{"payment_mode":"external","payment_method":"interac_etransfer"}'::jsonb,true),
    ('{"payment_mode":"interac_etransfer"}'::jsonb,true),
    ('{"payment_mode":"external","payment_method":"in_person"}'::jsonb,false),
    ('{"payment_mode":"in_person"}'::jsonb,false),
    ('{"payment_mode":"uu_pay","payment_method":"uu_pay"}'::jsonb,false),
    ('{"payment_mode":"external"}'::jsonb,false),
    ('{"payment_mode":"uu_pay","payment_method":"interac_etransfer"}'::jsonb,false),
    ('{}'::jsonb,false), (null::jsonb,false)
  ) as matrix(terms,expected)
  loop
    if coalesce(marketplace_private.payment_mode(item.terms) = 'external' and coalesce(item.terms->>'payment_method', item.terms->>'payment_mode') = 'interac_etransfer', false) is distinct from item.expected then
      raise exception 'Interac payment predicate regression';
    end if;
  end loop;
  for item in select * from (values
    ($v$public.marketplace_confirm_external_exchange(uuid,uuid)$v$, $v$2964df9f89c67752d0491929470c99ac$v$, $v$o.terms_snapshot->'terms'->>'payment_mode'='interac_etransfer'$v$, $v$coalesce(marketplace_private.payment_mode(o.terms_snapshot->'terms') = 'external' and coalesce(o.terms_snapshot->'terms'->>'payment_method', o.terms_snapshot->'terms'->>'payment_mode') = 'interac_etransfer', false)$v$, null::text, null::text),
    ($v$public.marketplace_confirm_interac_receipt(uuid)$v$, $v$c6d60c6038cac3ec0b3b312996bb2dfb$v$, $v$o.terms_snapshot->'terms'->>'payment_mode' <> 'interac_etransfer'$v$, $v$not coalesce(marketplace_private.payment_mode(o.terms_snapshot->'terms') = 'external' and coalesce(o.terms_snapshot->'terms'->>'payment_method', o.terms_snapshot->'terms'->>'payment_mode') = 'interac_etransfer', false)$v$, null::text, null::text),
    ($v$public.marketplace_get_order_interac_email(uuid)$v$, $v$8282a415bc079b1516c88d3760622418$v$, $v$o.terms_snapshot->'terms'->>'payment_mode' = 'interac_etransfer'$v$, $v$coalesce(marketplace_private.payment_mode(o.terms_snapshot->'terms') = 'external' and coalesce(o.terms_snapshot->'terms'->>'payment_method', o.terms_snapshot->'terms'->>'payment_mode') = 'interac_etransfer', false)$v$, null::text, null::text),
    ($v$public.marketplace_interac_payment_state(uuid)$v$, $v$e3351774a671df93af33163bf6949891$v$, $v$(o.terms_snapshot->'terms'->>'payment_mode') is distinct from 'interac_etransfer'$v$, $v$not coalesce(marketplace_private.payment_mode(o.terms_snapshot->'terms') = 'external' and coalesce(o.terms_snapshot->'terms'->>'payment_method', o.terms_snapshot->'terms'->>'payment_mode') = 'interac_etransfer', false)$v$, null::text, null::text),
    ($v$marketplace_private.guard_interac_completion()$v$, $v$6d32c7c030eb83a1b0446ae5de98d686$v$, $v$old.terms_snapshot->'terms'->>'payment_mode'='interac_etransfer'$v$, $v$coalesce(marketplace_private.payment_mode(old.terms_snapshot->'terms') = 'external' and coalesce(old.terms_snapshot->'terms'->>'payment_method', old.terms_snapshot->'terms'->>'payment_mode') = 'interac_etransfer', false)$v$, $v$new.terms_snapshot->'terms'->>'payment_mode'='interac_etransfer'$v$, $v$coalesce(marketplace_private.payment_mode(new.terms_snapshot->'terms') = 'external' and coalesce(new.terms_snapshot->'terms'->>'payment_method', new.terms_snapshot->'terms'->>'payment_mode') = 'interac_etransfer', false)$v$),
    ($v$marketplace_private.interac_order_participant(uuid)$v$, $v$d8d1236ff8c9d8fa22b38fefe6e7f355$v$, $v$o.terms_snapshot->'terms'->>'payment_mode'='interac_etransfer'$v$, $v$coalesce(marketplace_private.payment_mode(o.terms_snapshot->'terms') = 'external' and coalesce(o.terms_snapshot->'terms'->>'payment_method', o.terms_snapshot->'terms'->>'payment_mode') = 'interac_etransfer', false)$v$, null::text, null::text),
    ($v$public.marketplace_report_interac_payment(uuid,text)$v$, $v$69e263bc487240569cebc11a4ff981bc$v$, $v$o.terms_snapshot->'terms'->>'payment_mode' <> 'interac_etransfer'$v$, $v$not coalesce(marketplace_private.payment_mode(o.terms_snapshot->'terms') = 'external' and coalesce(o.terms_snapshot->'terms'->>'payment_method', o.terms_snapshot->'terms'->>'payment_mode') = 'interac_etransfer', false)$v$, null::text, null::text)
  ) as reviewed(signature,expected_hash,old_fragment,new_fragment,old_second,new_second)
  loop
    target := item.signature::regprocedure;
    select pg_catalog.pg_get_functiondef(p.oid), (to_jsonb(p)-'prosrc'-'proargdefaults') || jsonb_build_object('normalized_defaults',pg_catalog.pg_get_expr(p.proargdefaults,0)) into strict original,metadata
      from pg_catalog.pg_proc p where p.oid=target and p.prosecdef;
    if pg_catalog.md5(replace(original,chr(13),'')) <> item.expected_hash then
      raise exception 'Reviewed Interac definition drifted: %', item.signature;
    end if;
    if (length(original)-length(replace(original,item.old_fragment,''))) / length(item.old_fragment) <> 1 then
      raise exception 'Interac anchor missing or ambiguous: %',item.signature;
    end if;
    rewritten := replace(original,item.old_fragment,item.new_fragment);
    if item.old_second is not null then
      if (length(rewritten)-length(replace(rewritten,item.old_second,''))) / length(item.old_second) <> 1 then
        raise exception 'Interac completion anchor missing or ambiguous';
      end if;
      rewritten := replace(rewritten,item.old_second,item.new_second);
    end if;
    ids := array_append(ids,target);
    definitions := array_append(definitions,rewritten);
    baseline := array_append(baseline,metadata);
  end loop;
  if cardinality(ids)<>7 then raise exception 'Incomplete Interac preflight'; end if;
  -- All prechecks passed. CREATE OR REPLACE retains owners, ACLs and signatures.
  for i in 1..cardinality(ids) loop
    execute definitions[i];
    select (to_jsonb(p)-'prosrc'-'proargdefaults') || jsonb_build_object('normalized_defaults',pg_catalog.pg_get_expr(p.proargdefaults,0)) into strict metadata from pg_catalog.pg_proc p where p.oid=ids[i];
    if metadata is distinct from baseline[i] then
      raise exception 'Interac function metadata changed: %',ids[i]::regprocedure;
    end if;
    if pg_catalog.pg_get_functiondef(ids[i]) is distinct from definitions[i] then
      raise exception 'Interac function definition verification failed: %',ids[i]::regprocedure;
    end if;
  end loop;
  select to_jsonb(t) into strict trigger_after from pg_catalog.pg_trigger t
    where t.tgrelid='public.orders'::regclass and t.tgname='orders_interac_receipt_before_completion';
  if trigger_after is distinct from trigger_before then raise exception 'Interac completion trigger changed'; end if;
end;
$migration$;
commit;
