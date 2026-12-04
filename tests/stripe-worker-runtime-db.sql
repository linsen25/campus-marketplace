-- Worker runtime SQL contract candidate. Run ONLY in an unlinked, disposable,
-- offline PostgreSQL test instance after the audited migration chain is applied.
-- No provider calls, no production fixtures. The harness must set the marker
-- in the same connection, outside this transaction. This marker is not proof
-- of isolation; the harness must independently verify the database target.
BEGIN;
DO $$
BEGIN
  IF current_setting('uu.worker_runtime_isolated_test', true) IS DISTINCT FROM 'yes' THEN
    RAISE EXCEPTION 'BLOCKED: isolated worker runtime test marker required';
  END IF;
  IF EXISTS (SELECT 1 FROM marketplace_private.worker_runtime_runs) THEN
    RAISE EXCEPTION 'BLOCKED: expected empty isolated runtime history';
  END IF;
END $$;

-- Real roles: even a claimed service JWT must not bypass SQL role grants.
SELECT set_config('request.jwt.claim.role','service_role',true);
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
SET LOCAL ROLE anon;
DO $$ BEGIN
  BEGIN
    PERFORM public.marketplace_worker_observability('start','stripe_worker','acct_UuRuntimeFixture',NULL,'{"enabled":true,"stage":"dispatch"}');
    RAISE EXCEPTION 'anon unexpectedly executed runtime RPC';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  BEGIN
    PERFORM public.marketplace_worker_observability('start','stripe_worker','acct_UuRuntimeFixture',NULL,'{"enabled":true,"stage":"dispatch"}');
    RAISE EXCEPTION 'authenticated unexpectedly executed runtime RPC';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET LOCAL ROLE uu_admin_operator;
DO $$ BEGIN
  BEGIN
    PERFORM public.marketplace_worker_observability('start','stripe_worker','acct_UuRuntimeFixture',NULL,'{"enabled":true,"stage":"dispatch"}');
    RAISE EXCEPTION 'admin unexpectedly executed runtime RPC';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claim.role','service_role',true);
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
DO $$
DECLARE
  a jsonb; b jsonb; f jsonb; s jsonb;
  token uuid;
  platform constant text := 'acct_UuRuntimeFixture';
  finish_value constant jsonb := '{"status":"degraded","processedCount":3,"retryCount":1,"needsAttentionCount":1,"skippedDueToLease":false,"budgetInterrupted":true,"errorCodes":["budget_interrupted"],"phases":{"setup":{"processed":3,"retried":1,"needsAttention":1,"countsComplete":false}}}';
BEGIN
  BEGIN
    PERFORM count(*) FROM marketplace_private.worker_runtime_runs;
    RAISE EXCEPTION 'service_role unexpectedly read private runtime table';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  a := public.marketplace_worker_observability('start','stripe_worker',platform,NULL,'{"enabled":true,"stage":"dispatch"}');
  IF a->>'acquired' IS DISTINCT FROM 'true' OR a->>'token' IS NULL OR a->>'runId' IS NULL OR (a->>'leaseUntil')::timestamptz <= clock_timestamp() THEN
    RAISE EXCEPTION 'invalid acquired receipt';
  END IF;
  token := (a->>'token')::uuid;
  b := public.marketplace_worker_observability('start','stripe_worker',platform,NULL,'{"enabled":true,"stage":"dispatch"}');
  IF b->>'acquired' IS DISTINCT FROM 'false' OR b->>'status' IS DISTINCT FROM 'busy' OR b ? 'token' THEN
    RAISE EXCEPTION 'invalid busy receipt';
  END IF;
  BEGIN
    PERFORM public.marketplace_worker_observability('finish','stripe_worker','acct_UuOtherFixture',token,finish_value);
    RAISE EXCEPTION 'wrong platform accepted';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  BEGIN
    PERFORM public.marketplace_worker_observability('finish','stripe_worker',platform,gen_random_uuid(),finish_value);
    RAISE EXCEPTION 'wrong lease accepted';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  BEGIN
    PERFORM public.marketplace_worker_observability('finish','stripe_worker',platform,token,finish_value || '{"retryCount":-1}');
    RAISE EXCEPTION 'negative count accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  f := public.marketplace_worker_observability('finish','stripe_worker',platform,token,finish_value);
  IF f->>'runId' IS DISTINCT FROM a->>'runId' OR f->>'status' IS DISTINCT FROM 'degraded' OR f->>'completedAt' IS NULL OR f ? 'token' THEN
    RAISE EXCEPTION 'invalid completion receipt';
  END IF;
  BEGIN
    PERFORM public.marketplace_worker_observability('finish','stripe_worker',platform,token,finish_value);
    RAISE EXCEPTION 'completed lease accepted twice';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  -- Summary chooses latest START, so a busy run can mask the previous
  -- completed receipt. Use another actual start/finish to verify summary
  -- counts independently; verify the first receipt directly below.
  a := public.marketplace_worker_observability('start','stripe_worker',platform,NULL,'{"enabled":true,"stage":"dispatch"}');
  IF a->>'acquired' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'lease not reusable'; END IF;
  f := public.marketplace_worker_observability('finish','stripe_worker',platform,(a->>'token')::uuid,finish_value);
  IF f->>'status' IS DISTINCT FROM 'degraded' THEN RAISE EXCEPTION 'second completion mismatch'; END IF;
  s := public.marketplace_worker_observability('summary',NULL,platform,NULL,'{}');
  IF s#>>'{runs,stripe_worker,status}' IS DISTINCT FROM 'degraded'
     OR s#>>'{runs,stripe_worker,processedCount}' IS DISTINCT FROM '3'
     OR s#>>'{runs,stripe_worker,retryCount}' IS DISTINCT FROM '1'
     OR s#>>'{runs,stripe_worker,needsAttentionCount}' IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'summary counts do not match';
  END IF;
END $$;
RESET ROLE;

-- Insert a synthetic expired run as isolated-test owner, never modify a
-- production receipt. The actual RPC must recover it without waiting 10 min.
INSERT INTO marketplace_private.worker_runtime_runs
 (run_key,worker_kind,stage,provider_platform,enabled,status,lease,lease_until,started_at,created_at,updated_at)
VALUES (gen_random_uuid(),'stripe_worker','dispatch','acct_UuRuntimeFixture',true,'running',gen_random_uuid(),clock_timestamp()-interval '1 minute',clock_timestamp()-interval '11 minutes',clock_timestamp()-interval '11 minutes',clock_timestamp()-interval '11 minutes');
SET LOCAL ROLE service_role;
DO $$
DECLARE a jsonb; f jsonb;
BEGIN
  a := public.marketplace_worker_observability('start','stripe_worker','acct_UuRuntimeFixture',NULL,'{"enabled":false,"stage":"dispatch"}');
  IF a->>'acquired' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'expired lease was not recovered'; END IF;
  f := public.marketplace_worker_observability('finish','stripe_worker','acct_UuRuntimeFixture',(a->>'token')::uuid,
    '{"status":"disabled","processedCount":0,"retryCount":0,"needsAttentionCount":0,"skippedDueToLease":false,"budgetInterrupted":false,"errorCodes":[],"phases":{}}');
  IF f->>'status' IS DISTINCT FROM 'disabled' THEN RAISE EXCEPTION 'disabled receipt mismatch'; END IF;
END $$;
RESET ROLE;
DO $$
BEGIN
  IF (SELECT count(*) FROM marketplace_private.worker_runtime_runs WHERE status='interrupted' AND error_codes=ARRAY['lease_expired'] AND lease IS NULL AND completed_at IS NOT NULL) <> 1 THEN
    RAISE EXCEPTION 'expired run history mismatch';
  END IF;
  IF EXISTS (SELECT 1 FROM marketplace_private.worker_runtime_runs WHERE status='running') THEN RAISE EXCEPTION 'runtime lease not released'; END IF;
  IF (SELECT count(*) FROM marketplace_private.worker_runtime_runs WHERE status='degraded' AND processed_count=3 AND retry_count=1 AND needs_attention_count=1 AND budget_interrupted AND lease IS NULL) <> 2 THEN RAISE EXCEPTION 'persisted metrics mismatch'; END IF;
  IF (SELECT count(*) FROM marketplace_private.worker_runtime_runs WHERE status='busy' AND skipped_due_to_lease AND lease IS NULL) <> 1 THEN RAISE EXCEPTION 'busy run history mismatch'; END IF;
  BEGIN
    UPDATE marketplace_private.worker_runtime_runs SET processed_count=0 WHERE status='degraded';
    RAISE EXCEPTION 'completed history unexpectedly mutable';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    DELETE FROM marketplace_private.worker_runtime_runs WHERE status='disabled';
    RAISE EXCEPTION 'completed history unexpectedly deletable';
  EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
ROLLBACK;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM marketplace_private.worker_runtime_runs) THEN RAISE EXCEPTION 'fixture rollback failed'; END IF;
END $$;
SELECT 'PASS actual worker runtime SQL contract and rollback (sequential contention; not concurrent connections)' AS result;
