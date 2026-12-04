// Real disposable local PostgreSQL test of new push migration; minimal Auth and notifications fixture, not full Supabase.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')

const bin = (name) =>
  path.join(process.env.PG_BIN || 'C:/pgsql/bin', name + (process.platform === 'win32' ? '.exe' : ''))
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith('PG'))
)
function run(name, args, input) {
  const result = spawnSync(bin(name), args, {
    input,
    env,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30000,
    maxBuffer: 4 * 1024 * 1024,
  })
  assert.equal(result.status, 0, result.stderr || result.error?.message)
  return result.stdout || ''
}
const uuid = (tail) =>
  `00000000-0000-4000-8000-${String(tail).padStart(12, '0')}`

async function freePort() {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}

function waitForPostgres(port, child) {
  return new Promise((resolve, reject) => {
    let settled = false
    let stderr = ''
    const finish = (error) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      child.off('error', onError)
      child.off('exit', onExit)
      error ? reject(error) : resolve()
    }
    const tryConnect = () => {
      const ready = spawnSync(
        bin('pg_isready'),
        ['-h', '127.0.0.1', '-p', String(port), '-d', 'postgres'],
        { env, windowsHide: true }
      )
      if (ready.status === 0) return finish()
      if (!settled) setTimeout(tryConnect, 50)
    }
    const onError = (error) => finish(error)
    const onExit = (code) =>
      finish(new Error(`postgres exited during startup (${code}): ${stderr}`))
    const timeout = setTimeout(
      () => finish(new Error(`postgres did not start: ${stderr}`)),
      10000
    )
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString()
    })
    child.once('error', onError)
    child.once('exit', onExit)
    tryConnect()
  })
}

async function stopPostgres(child) {
  if (!child || child.exitCode !== null) return
  await new Promise((resolve) => {
    const timeout = setTimeout(resolve, 5000)
    child.once('exit', () => {
      clearTimeout(timeout)
      resolve()
    })
    child.kill()
  })
}

async function main() {
  assert.ok(process.argv.length === 3 && fs.existsSync(process.argv[2]), 'candidate SQL file required')
  const port = await freePort()
  // The isolated cluster is runtime data, not a repository artifact. Keeping it
  // under the OS temp root also avoids Windows EPERM failures in read-only or
  // synchronized worktrees.
  const folder = fs.mkdtempSync(
    path.join(os.tmpdir(), 'uu-web-push-')
  )
  const data = path.join(folder, 'data')
  const args = [
    '-X',
    '-v',
    'ON_ERROR_STOP=1',
    '-Atq',
    '-h',
    '127.0.0.1',
    '-p',
    String(port),
    '-U',
    'web_push_fixture',
    '-d',
    'postgres',
  ]
  let postgres
  try {
    run('initdb', [
      '-D',
      data,
      '-U',
      'web_push_fixture',
      '--auth=trust',
      '--no-locale',
      '--encoding=UTF8',
    ])
    postgres = spawn(bin('postgres'), [
      '-D',
      data,
      '-h',
      '127.0.0.1',
      '-p',
      String(port),
    ], { env, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
    await waitForPostgres(port, postgres)
    const sql = (source) => run('psql', args, source)
    assert.equal(path.resolve(sql('show data_directory;').trim()).toLowerCase(), path.resolve(data).toLowerCase(), 'Refusing any database except this disposable cluster')

    const u1=uuid(1),u2=uuid(2),s1=uuid(3),s2=uuid(4),s3=uuid(5),n1=uuid(6),n2=uuid(7),n3=uuid(8),n4=uuid(9)
    const ep='https://fcm.googleapis.com/fcm/send/test1', ep2='https://fcm.googleapis.com/fcm/send/test2'
    const sub=(endpoint)=>JSON.stringify({endpoint,p256dh:'B'+'A'.repeat(86),auth:'A'.repeat(22)})
    const prefix=(user,session,role='authenticated')=>`set role ${role}; set request.jwt.claims = '${JSON.stringify({sub:user,session_id:session,role})}';`
    const request=(user,session,statement,role)=>sql(prefix(user,session,role)+statement).trim().split('\n').at(-1)
    const fail=(statement,code)=>{const r=spawnSync(bin('psql'),[...args,'-v','VERBOSITY=verbose'],{input:statement,env,encoding:'utf8',timeout:30000,windowsHide:true});assert.notEqual(r.status,0);assert.match(r.stderr,new RegExp(code))}
    sql(`
      create schema auth; create schema marketplace_private;
      create role anon noinherit; create role authenticated noinherit; create role service_role bypassrls;
      grant usage on schema auth to anon,authenticated,service_role;
      create table auth.users(id uuid primary key, email_confirmed_at timestamptz, role text, email text);
      create table auth.sessions(id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade,not_after timestamptz);
      create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
      create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
      create function marketplace_private.is_verified_user() returns boolean language sql stable security definer set search_path='' as $$select exists(select 1 from auth.users where id=auth.uid() and email_confirmed_at is not null)$$;
      create function marketplace_private.require_notification_worker() returns void language plpgsql stable set search_path='' as $$begin
 if auth.jwt()->>'role' is distinct from 'service_role'
 or (false) then
 raise exception 'Trusted staging worker required.' using errcode='42501';end if;
end;$$;
      revoke all on function marketplace_private.require_notification_worker() from public,anon,authenticated,service_role;
      create table public.notifications(id uuid primary key, recipient_user_id uuid not null, event_type text not null, read_at timestamptz, destination jsonb not null);
      create function marketplace_private.fixture_projector() returns trigger language plpgsql as $$begin return new;end;$$;
      create trigger notification_delivery_projector after insert or update on public.notifications for each row execute function marketplace_private.fixture_projector();
      insert into auth.users values('${u1}',now(),'authenticated','one@example.invalid'),('${u2}',now(),'authenticated','two@example.invalid');
      insert into auth.sessions values('${s1}','${u1}',null),('${s2}','${u2}',null),('${s3}','${u1}',null);
      insert into notifications values('${n1}','${u1}','new_message',null,'{}');
    `)
    sql(fs.readFileSync(process.argv[2],'utf8'))
    const dev=(user,session,action,data)=>request(user,session,`select public.marketplace_web_push_device('${action}','${user}','${data}'::jsonb);`)
    assert.equal(JSON.parse(dev(u1,s1,'enable',sub(ep))).enabled,true)
    assert.equal(JSON.parse(dev(u1,s1,'enable',sub(ep))).enabled,true)
    assert.equal(JSON.parse(dev(u2,s2,'status',JSON.stringify({endpoint:ep}))).enabled,false)
    fail(prefix(u2,s2)+`select public.marketplace_web_push_device('enable','${u2}','${sub(ep)}');`,'23505')
    fail(prefix(u1,s1)+`select public.marketplace_web_push_device('enable','${u1}','${sub('https://evil.invalid/test')}');`,'23514')
    fail(prefix(u2,s2)+`select public.marketplace_web_push_device('status','${u1}','${JSON.stringify({endpoint:ep})}');`,'42501')
    assert.equal(sql('select count(*) from marketplace_private.web_push_deliveries;').trim(),'0')
    sql(`insert into notifications values('${n2}','${u1}','new_message',null,'{"section":"messages"}'),('${n3}','${u2}','new_message',null,'{}'),('${n4}','${u1}','notification_test',null,'{}');`)
    assert.equal(sql('select count(*) from marketplace_private.web_push_deliveries;').trim(),'1')
    console.log('PASS real PostgreSQL registration, owner/session binding, duplicate endpoint, event recipient and no historical replay')
    const worker=(statement)=>request(u1,s1,statement,'service_role')
    const claim=JSON.parse(worker('select public.marketplace_claim_web_push(3);'))
    assert.equal(claim.length,1);const d=claim[0]
    assert.equal(d.subscription.endpoint,ep)
    assert.equal(worker(`select public.marketplace_authorize_web_push('${d.id}','${d.lease}');`),'t')
    assert.equal(JSON.parse(worker('select public.marketplace_claim_web_push(3);')).length,0)
    const resolve=(user,session)=>request(user,session,`select public.marketplace_resolve_web_push('${d.id}','${user}');`)
    assert.equal(JSON.parse(resolve(u1,s1)).eventType,'new_message')
    assert.equal(resolve(u2,s2),'');assert.equal(resolve(u1,s3),'')
    assert.equal(worker(`select public.marketplace_finish_web_push('${d.id}','${uuid(99)}','sent');`),'f')
    assert.equal(worker(`select public.marketplace_finish_web_push('${d.id}','${d.lease}','retry');`),'t')
    assert.equal(sql(`select state||':'||attempts from marketplace_private.web_push_deliveries where id='${d.id}';`).trim(),'queued:1')
    sql(`update marketplace_private.web_push_deliveries set available_at=now()-interval '1 second' where id='${d.id}';`)
    const retry=JSON.parse(worker('select public.marketplace_claim_web_push(3);'))[0];assert.notEqual(retry.lease,d.lease)
    sql(`update notifications set read_at=now() where id='${n2}';`)
    assert.equal(worker(`select public.marketplace_authorize_web_push('${retry.id}','${retry.lease}');`),'f')
    assert.equal(worker(`select public.marketplace_finish_web_push('${retry.id}','${retry.lease}','skipped');`),'t')
    console.log('PASS real PostgreSQL bounded lease, stale receipt rejection, retry, read suppression, current session resolve')
    fail(prefix(u1,s1)+'select public.marketplace_claim_web_push(3);','42501')
    fail('set role anon; select public.marketplace_web_push_device(null,null,null);','42501')
    for(const role of ['anon','authenticated','service_role'])for(const table of ['web_push_devices','web_push_deliveries'])assert.equal(sql(`select has_table_privilege('${role}','marketplace_private.${table}','SELECT');`).trim(),'f')
    assert.equal(sql("select count(*) from pg_class where oid in ('marketplace_private.web_push_devices'::regclass,'marketplace_private.web_push_deliveries'::regclass) and relrowsecurity;").trim(),'2')
    assert.equal(JSON.parse(dev(u1,s1,'disable',JSON.stringify({endpoint:ep}))).enabled,false)
    assert.equal(sql('select count(*) from marketplace_private.web_push_deliveries;').trim(),'0')
    assert.equal(JSON.parse(dev(u1,s1,'enable',sub(ep2))).enabled,true)
    sql(`delete from auth.sessions where id='${s1}';`)
    assert.equal(sql('select count(*) from marketplace_private.web_push_devices;').trim(),'0')
    fail(prefix(u1,s1)+`select public.marketplace_web_push_device('enable','${u1}','${sub(ep)}');`,'42501')
    console.log('PASS real PostgreSQL RLS/ACL, authenticated vs worker RPC, unsubscribe, revoked session cascade')
  } finally {
    await stopPostgres(postgres)
    fs.rmSync(folder,{recursive:true,force:true,maxRetries:5,retryDelay:200})
  }
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
