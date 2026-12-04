'use strict';
// Offline transport contract: execute the exact Edge source in Node, not a deployed Edge runtime.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');
const ts = require('typescript');
const source = fs.readFileSync(path.join(__dirname, '../supabase/functions/admin-customer-email/index.ts'));
assert.equal(crypto.createHash('sha256').update(source).digest('hex'), '7f43d81a2bb882a6140bf51fb10739eb519cad190ad97de39ac2082648418b31', 'Reviewed Edge source changed');
const output = ts.transpileModule(source.toString('utf8'), {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,strict:true},reportDiagnostics:true});
assert.equal((output.diagnostics||[]).filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);
const uu='https://uqhyjpjiznpgomuizfqe.supabase.co';
const actor='10000000-0000-4000-8000-000000000001';
const id='10000000-0000-4000-8000-000000000002';
const lease='10000000-0000-4000-8000-000000000003';
const user={id:actor,role:'uu_admin_operator',email_confirmed_at:'2026-12-01T00:00:00Z',email:'test_admin@admin.uu.invalid'};
const envelope={from:'UU <support@example.invalid>',to:['customer@example.invalid'],subject:'Support',text:'Usual & Unusual\n\nTest message\n\nUU Customer Support'};
const providerId='test-provider-id';
const observedAfter='2026-12-03T00:00:00Z';
const baseEnv={SUPABASE_URL:uu,SUPABASE_ANON_KEY:'mock-anon',SUPABASE_SERVICE_ROLE_KEY:'mock-service',RESEND_API_KEY:'mock-send',COMMUNICATION_EMAIL_FROM:envelope.from,COMMUNICATION_EMAIL_ENABLED:'true',RESEND_TEST_RECIPIENT:envelope.to[0],COMMUNICATION_RESEND_READ_KEY:'mock-read'};
const response=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
const authStep=(value=user,status=200)=>({url:uu+'/auth/v1/user',check:o=>{assert.equal(o.headers.apikey,'mock-anon');assert.equal(o.headers.Authorization,'Bearer mock-admin');},body:value,status});
const rpcStep=(action,payload,body,status=200)=>({url:uu+'/rest/v1/rpc/marketplace_admin_customer_mail',check:o=>{assert.equal(o.method,'POST');assert.equal(o.headers.apikey,'mock-service');assert.equal(o.headers.Authorization,'Bearer mock-service');assert.deepEqual(JSON.parse(o.body),{p_action:action,p_actor:actor,p_id:id,p_payload:payload});},body,status});
const claimPayload=(testOnly=true)=>({from:envelope.from,testRecipient:envelope.to[0],testOnly});
const claim=(job={state:'claimed',id,lease,envelope},testOnly=true,status=200)=>rpcStep('claim',claimPayload(testOnly),job,status);
const sendStep=(body={id:providerId},status=200,options={})=>({url:'https://api.resend.com/emails',check:o=>{assert.equal(o.method,'POST');assert.equal(o.headers.Authorization,'Bearer mock-send');assert.equal(o.headers['Idempotency-Key'],`uu-customer/${id}`);assert.deepEqual(JSON.parse(o.body),envelope);},body,status,...options});
const finish=(code=null,state='accepted',status=200)=>rpcStep('finish',{lease,providerId:code===null?providerId:null,code},{state},status);
const lookup=(job={state:'accepted',providerId,observedAfter})=>rpcStep('lookup',{},job);
const getProvider=(body={id:providerId,last_event:'delivered'},status=200)=>({url:'https://api.resend.com/emails/'+providerId,check:o=>{assert.equal(o.headers.Authorization,'Bearer mock-read');assert.ok(!o.method||o.method==='GET');},body,status});
const observe=(event='delivered',state='accepted')=>rpcStep('observe',{providerId,event,observedAfter},{state});
async function run(name,{steps=[],env={},method='POST',authorization='Bearer mock-admin',body={id,mode:'send'},raw,status=200,state,timeoutCall}={}){
  const queue=[...steps],violations=[]; let handler, timers=0, timeoutObserved=false;
  const context=vm.createContext({exports:{},Response,AbortController,
    Deno:{env:{get:k=>({...baseEnv,...env})[k]},serve:h=>{assert.equal(handler,undefined);handler=h;}},
    setTimeout:(fn,ms)=>{assert.equal(ms,8000);timers++;return setTimeout(fn,timers===timeoutCall?0:ms);},clearTimeout,
    fetch:async(url,o={})=>{
      const step=queue.shift();
      try{assert.ok(step,'Unexpected network call');assert.equal(url,step.url);assert.ok(o.signal instanceof AbortSignal);step.check?.(o);}
      catch(e){violations.push(e.message);throw new Error('Mock transport rejected call');}
      if(step.timeout){await new Promise((_,reject)=>{const abort=()=>{timeoutObserved=true;reject(new Error('aborted'));};if(o.signal.aborted)abort();else o.signal.addEventListener('abort',abort,{once:true});});}
      if(step.reject)throw new Error('mock network failure');
      return response(step.body,step.status);
    }});
  // Reviewed source has no imports. No real fetch, process, require, or Deno network API provided.
  new vm.Script(output.outputText,{filename:'reviewed-admin-customer-email.js'}).runInContext(context,{timeout:1000});
  assert.equal(typeof handler,'function');
  const headers=authorization?{Authorization:authorization}:{};
  const req=new Request('https://offline.invalid',{method,headers,...(method==='GET'?{}:{body:raw??JSON.stringify(body)})});
  const result=await handler(req);const data=await result.json();
  assert.deepEqual(violations,[],name);assert.equal(queue.length,0,`${name}: unconsumed mock calls`);
  assert.equal(result.status,status,name);assert.equal(result.headers.get('Cache-Control'),'no-store');
  if(state!==undefined)assert.deepEqual(data,{id,mode:body.mode,viewerId:actor,state},name);
  else assert.equal(typeof data.error,'string',name);
  if(timeoutCall)assert.equal(timeoutObserved,true,name);
  const serialized=JSON.stringify(data);for(const secret of ['mock-service','mock-send','mock-read',lease,envelope.to[0],providerId])assert.ok(!serialized.includes(secret),`${name}: secret leaked`);
  console.log('PASS '+name);
}
(async()=>{
  await run('GET refused',{method:'GET',status:405});
  await run('canonical URL required',{env:{SUPABASE_URL:'https://wrong.invalid'},status:503});
  await run('missing service configuration',{env:{SUPABASE_SERVICE_ROLE_KEY:undefined},status:503});
  await run('missing bearer refused',{authorization:'',status:401});
  await run('invalid auth refused',{steps:[authStep({},401)],status:403});
  await run('non-admin role refused',{steps:[authStep({...user,role:'authenticated'})],status:403});
  await run('unconfirmed admin refused',{steps:[authStep({...user,email_confirmed_at:null})],status:403});
  await run('wrong admin identity namespace refused',{steps:[authStep({...user,email:'test@example.invalid'})],status:403});
  await run('caller cannot specify recipient or actor',{steps:[authStep()],body:{id,mode:'send',to:'other@example.invalid'},status:400});
  await run('oversized body refused',{steps:[authStep()],raw:'x'.repeat(2049),status:400});
  await run('invalid JSON refused',{steps:[authStep()],raw:'{',status:400});
  await run('default send disabled',{steps:[authStep()],env:{COMMUNICATION_EMAIL_ENABLED:undefined},status:503});
  await run('DB role rejection stops before provider',{steps:[authStep(),claim({},true,403)],status:503});
  await run('test recipient or preference blocked by DB',{steps:[authStep(),claim({state:'blocked'})],state:'blocked'});
  await run('busy DB lease does not send',{steps:[authStep(),claim({state:'sending'})],state:'sending'});
  await run('existing accepted record does not resend',{steps:[authStep(),claim({state:'accepted'})],state:'accepted'});
  await run('mismatched envelope ID refused',{steps:[authStep(),claim({state:'claimed',id:actor,lease,envelope})],status:503});
  await run('invalid multi-recipient envelope refused',{steps:[authStep(),claim({state:'claimed',id,lease,envelope:{...envelope,to:['a@example.invalid','b@example.invalid']}})],status:503});
  await run('accepted provider receipt and idempotency binding',{steps:[authStep(),claim(),sendStep(),finish()],state:'accepted'});
  await run('explicit verified-recipient setting forwarded',{env:{COMMUNICATION_EMAIL_ALLOW_VERIFIED_RECIPIENTS:'true'},steps:[authStep(),claim({state:'blocked'},false)],state:'blocked'});
  for(const [http,code,state] of [[429,'rate_limited','retryable'],[409,'provider_unavailable','retryable'],[500,'provider_unavailable','retryable'],[400,'provider_rejected','failed']])await run('provider HTTP '+http+' mapping',{steps:[authStep(),claim(),sendStep({},http),finish(code,state)],state});
  await run('provider request timeout aborts',{steps:[authStep(),claim(),sendStep({},200,{timeout:true}),finish('timeout','retryable')],timeoutCall:3,state:'retryable'});
  await run('uncertain acknowledgement retains retryable result',{steps:[authStep(),claim(),sendStep({}),finish('timeout','retryable')],state:'retryable'});
  await run('provider network error remains unknown when DB says unknown',{steps:[authStep(),claim(),sendStep({},200,{reject:true}),finish('timeout','unknown')],state:'unknown'});
  await run('failed finish cannot claim success',{steps:[authStep(),claim(),sendStep(),finish(null,'accepted',409)],status:503});
  await run('refresh requires separate read credential',{env:{COMMUNICATION_RESEND_READ_KEY:undefined},body:{id,mode:'refresh'},steps:[authStep()],status:503});
  await run('refresh binds observed provider ID and event',{body:{id,mode:'refresh'},steps:[authStep(),lookup(),getProvider(),observe()],state:'accepted'});
  await run('refresh bounce is observation not new send',{body:{id,mode:'refresh'},steps:[authStep(),lookup(),getProvider({id:providerId,last_event:'bounced'}),observe('bounced')],state:'accepted'});
  await run('refresh rejects mismatched provider ID',{body:{id,mode:'refresh'},steps:[authStep(),lookup(),getProvider({id:'different',last_event:'delivered'})],status:503});
  await run('refresh rejects unrecognized event',{body:{id,mode:'refresh'},steps:[authStep(),lookup(),getProvider({id:providerId,last_event:'unexpected'})],status:503});
  await run('refresh requires DB acceptance of observation',{body:{id,mode:'refresh'},steps:[authStep(),lookup(),getProvider(),observe('delivered','failed')],status:503});
  console.log('PASS reviewed Edge handler transport contracts (Node VM, mocked HTTP/RPC; not Deno or real delivery)');
})().catch(e=>{console.error('FAIL offline transport contract:',e.message);process.exitCode=1;});
