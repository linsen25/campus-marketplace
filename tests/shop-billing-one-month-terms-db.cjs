const fs = require('node:fs')
const path = require('node:path')
const net = require('node:net')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')

const root = path.resolve(__dirname, '..')
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith('PG'))
)
const bin = (name) =>
  path.join(process.env.PG_BIN || 'C:/pgsql/bin', `${name}.exe`)
const run = (name, args, input) => {
  const result = spawnSync(bin(name), args, {
    input,
    env,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 60000,
  })
  assert.equal(result.status, 0, result.stderr || result.error?.message)
  return result.stdout
}
const migration = (name) =>
  fs.readFileSync(path.join(root, 'supabase/migrations', name), 'utf8')

async function main() {
  const port = await new Promise((resolve) => {
    const server = net.createServer()
    server.listen(0, '127.0.0.1', () => {
      const value = server.address().port
      server.close(() => resolve(value))
    })
  })
  const folder = fs.mkdtempSync(
    path.join(root, 'tests/artifacts/shop-billing-one-month-')
  )
  const data = path.join(folder, 'data')
  let started = false
  try {
    run('initdb', ['-D', data, '-U', 'billing_test', '--auth=trust', '--no-locale'])
    run('pg_ctl', ['-D', data, '-l', path.join(folder, 'postgres.log'), '-o', `-h 127.0.0.1 -p ${port}`, 'start'])
    started = true
    const args = ['-X', '-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1', '-p', String(port), '-U', 'billing_test', '-d', 'postgres', '-At']
    const sql = (text) => run('psql', args, text)
    sql(`
      create schema extensions; create extension if not exists pgcrypto with schema extensions; create extension if not exists btree_gist with schema extensions;
      create schema auth; create schema marketplace_private;
      create role anon noinherit; create role authenticated noinherit; create role service_role bypassrls;
      create table auth.users(id uuid primary key); create table public.shops(id uuid primary key,owner_id uuid unique not null);
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      create function auth.role() returns text language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claim.role',true),''),'authenticated')$$;
      create function marketplace_private.is_western_user() returns boolean language sql stable as $$select true$$;
      insert into auth.users values('10000000-0000-4000-8000-000000000001'),('10000000-0000-4000-8000-000000000002');
      insert into public.shops values('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001'),('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002');
    `)
    for (const file of [
      '202610190003_shop_membership_authority.sql',
      '20261117160034_shop_billing_security_foundation.sql',
      '20261117161641_shop_billing_checkout_command.sql',
      '20261117164538_shop_billing_webhook_foundation.sql',
      '20261117175102_shop_billing_membership_provider_terms.sql',
      '20261117212126_shop_billing_invoice_reconciliation.sql',
      '20261118024311_shop_billing_invoice_proof_entitlements.sql',
      '20261119120000_shop_billing_checkout_terms.sql',
      '20261119143000_shop_billing_one_month_payment_terms.sql',
    ]) sql(migration(file))
    const output = sql(`
      create function public.p1_assert(ok boolean,label text) returns void language plpgsql as $$begin if ok is distinct from true then raise exception 'p1: %',label; end if; end$$;
      create function public.p1_reject(statement text,code text) returns void language plpgsql as $$begin begin execute statement; exception when others then if sqlstate=code then return; end if; raise; end; raise exception 'unexpected success'; end$$;
      insert into marketplace_private.shop_memberships(owner_id) values('10000000-0000-4000-8000-000000000001');
      insert into marketplace_private.shop_billing_customers(id,owner_id,provider_account_id,provider_customer_id) values('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','acct_Test','cus_Test');
      insert into marketplace_private.shop_billing_checkout_commands(owner_id,action_id,provider_account_id,tier,billing_term,checkout_mode,provider_price_id,membership_revision,input_digest,state,billing_customer_id,provider_checkout_session_id) values('10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','acct_Test','plus','one_month','payment','price_Once',0,'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','checkout_created','30000000-0000-4000-8000-000000000001','cs_testOnce');
      set role service_role; select set_config('request.jwt.claim.role','service_role',false);
      select public.marketplace_shop_billing_reconcile_one_month_payment('10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','acct_Test','{"customerId":"cus_Test","sessionId":"cs_testOnce","paymentIntentId":"pi_Once","priceId":"price_Once","tier":"plus","currency":"CAD","amountPaidCents":"299","paidAt":"2027-01-01T00:00:00Z","servicePeriodStart":"2027-01-01T00:00:00Z","servicePeriodEnd":"2027-02-01T00:00:00Z","providerVersion":"2027-01-01T00:00:00Z"}');
      select public.marketplace_shop_billing_reconcile_one_month_payment('10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','acct_Test','{"customerId":"cus_Test","sessionId":"cs_testOnce","paymentIntentId":"pi_Once","priceId":"price_Once","tier":"plus","currency":"CAD","amountPaidCents":"299","paidAt":"2027-01-01T00:00:00Z","servicePeriodStart":"2027-01-01T00:00:00Z","servicePeriodEnd":"2027-02-01T00:00:00Z","providerVersion":"2027-01-01T00:00:00Z"}');
      reset role; set role authenticated; select set_config('request.jwt.claim.role','authenticated',false);
      select set_config('p1.payment_proof_id',(select id::text from marketplace_private.shop_billing_payment_proofs where provider_payment_intent_id='pi_Once'),false);
      set role service_role; select set_config('request.jwt.claim.role','service_role',false);
      select public.marketplace_shop_billing_apply_one_month_payment_proof(current_setting('p1.payment_proof_id')::uuid);
      select public.marketplace_shop_billing_apply_one_month_payment_proof(current_setting('p1.payment_proof_id')::uuid);
      reset role; set role authenticated; select set_config('request.jwt.claim.role','authenticated',false);
      select public.p1_assert((select count(*)=1 from marketplace_private.shop_membership_one_month_provider_terms),'one payment term');
      select public.p1_assert((marketplace_private.shop_entitlements('10000000-0000-4000-8000-000000000001','2027-01-15T00:00:00Z')->>'purchaseMode')='one_month','projection uses payment term');
      select public.p1_reject($q$select * from marketplace_private.shop_billing_payment_proofs$q$,'42501');
      select public.p1_reject($q$select public.marketplace_shop_billing_apply_one_month_payment_proof('00000000-0000-4000-8000-000000000001')$q$,'42501');
      reset role;
    `)
    assert.equal(typeof output, 'string')
    console.log('PASS isolated One-month Billing PostgreSQL: payment proof, exact-term idempotency, unified projection, and private-table denial.')
  } finally {
    if (started) run('pg_ctl', ['-D', data, '-m', 'immediate', '-w', '-t', '5', 'stop'])
    fs.rmSync(folder, { recursive: true, force: true })
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1 })
