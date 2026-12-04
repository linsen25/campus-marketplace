const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8')
function load(p, stubs={}) {
  const result=ts.transpileModule(read(p),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},reportDiagnostics:true})
  assert.equal(result.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0,p)
  const mod={exports:{}}
  new Function('require','module','exports',result.outputText)(name=>{assert.ok(Object.hasOwn(stubs,name),`Unexpected import ${name}`);return stubs[name]},mod,mod.exports)
  return mod.exports
}
const contract=load('lib/admin-customer-communications.ts')
const actor='11111111-1111-4111-8111-111111111111',id='22222222-2222-4222-8222-222222222222',recipientId='33333333-3333-4333-8333-333333333333'
const access={viewerId:actor,role:'administrator',audit:true,platform:true,reports:false}
const draft={id,recipientId,channel:'both',subject:'Support',message:'Fixture'}
const message={...draft,actorId:actor,recipientName:'Fixture',at:'2026-12-04T00:00:00Z',inAppState:'recorded',emailState:'queued',providerEvent:null,observedAt:null,attempts:0,retryAt:null,errorCode:null}
assert.ok(contract.validPayload('send',draft));assert.ok(!contract.validPayload('send',{...draft,email:'other@example.invalid'}));assert.ok(!contract.validPayload('send',{...draft,subject:'Subject\nBCC: example'}));assert.ok(!contract.validPayload('send',{...draft,message:'\u0000'}));assert.ok(!contract.validPayload('sent',{at:null,id}))
assert.ok(contract.validReceipt({access,action:'send',data:message},actor,'send'))
assert.ok(!contract.validReceipt({access:{...access,viewerId:id},action:'send',data:message},actor,'send'))
assert.ok(!contract.validReceipt({access:{...access,role:'auditor',platform:false},action:'send',data:message},actor,'send'))
class ListingApiError extends Error{constructor(message,status=400){super(message);this.status=status}}
let actorRole=access,requests=[],authStatus=200,csrf=true,current=message
const handler=load('pages/api/admin/communications.ts',{
  '@/lib/listing-validation':{ListingApiError},'@/lib/server/admin-auth':{requireAdminUser:async()=>{if(authStatus!==200)throw new ListingApiError('Denied',authStatus);return{id:actor}},requireSameOriginWrite:()=>{if(!csrf)throw new ListingApiError('Denied',403)}},
  '@/lib/supabase/server':{createAdminClient:()=>({auth:{getSession:async()=>({data:{session:{user:{id:actor},access_token:'fixture-only'}},error:null})},rpc:async(name,p)=>{requests.push(p);return{data:{access:actorRole,action:p.p_action,data:p.p_action==='sent'?{rows:[],next:null}:current},error:null}}})},
  '@/lib/marketplace-test-environment':{configuredUuProjectRef:()=> 'fixture',marketplaceTestUrl:()=> 'https://fixture.invalid'},'@/lib/admin-customer-communications':contract
}).default
async function call(method,query={},body){const headers={},res={code:0,body:null,setHeader(k,v){headers[k]=v},status(n){this.code=n;return this},json(b){this.body=b;return this}};await handler({method,query,body},res);assert.match(headers['Cache-Control'],/no-store/);return res}
;(async()=>{
  const originalFetch=global.fetch,originalKey=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  let providerCalls=0
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY='fixture-only'
  global.fetch=async(url,opts)=>{providerCalls++;assert.equal(url,'https://fixture.invalid/functions/v1/admin-customer-email');assert.deepEqual(JSON.parse(opts.body),{id,mode:'send'});current={...message,emailState:'accepted',attempts:1};return new Response(JSON.stringify({id,viewerId:actor,mode:'send'}),{status:200})}
  try{
    assert.equal((await call('DELETE')).code,405)
    authStatus=401;assert.equal((await call('GET',{action:'sent'})).code,401);authStatus=200
    csrf=false;assert.equal((await call('POST',{}, {viewerId:actor,action:'send',payload:draft})).code,403);csrf=true
    assert.equal((await call('POST',{}, {viewerId:id,action:'send',payload:draft})).code,400)
    assert.equal((await call('POST',{}, {viewerId:actor,action:'send',payload:{...draft,email:'forbidden'}})).code,400)
    assert.equal((await call('GET',{action:'send'})).code,400);assert.equal(requests.length,0)
    assert.equal((await call('GET',{action:'sent'})).code,200)
    let res=await call('POST',{}, {viewerId:actor,action:'send',payload:draft});assert.equal(res.code,200);assert.equal(res.body.data.emailState,'accepted');assert.equal(res.body.action,'get');assert.equal(providerCalls,1)
    res=await call('POST',{}, {viewerId:actor,action:'send',payload:draft});assert.equal(res.code,200);assert.equal(providerCalls,1)
    actorRole={...access,role:'auditor',platform:false};assert.equal((await call('POST',{}, {viewerId:actor,action:'dispatch',payload:{id}})).code,403);assert.equal(providerCalls,1)
    actorRole=access;current=message;global.fetch=async()=>{throw new Error('synthetic transport failure')};res=await call('POST',{}, {viewerId:actor,action:'send',payload:draft});assert.equal(res.code,200);assert.equal(res.body.data.emailState,'queued');assert.ok(res.body.transportError)
    for(const p of ['components/admin/admin-communications.tsx','components/admin/admin-directory.tsx','pages/admin/index.tsx','lib/notification-inbox-presentation.ts','lib/notification-presentation.ts','supabase/functions/admin-customer-email/index.ts']){const r=ts.transpileModule(read(p),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX},reportDiagnostics:true});assert.equal(r.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0,p)}
    assert.match(read('pages/admin/index.tsx'),/view === 'communications' && canReadCommunications\(access\)/)
    assert.match(read('components/admin/admin-directory.tsx'),/Contact User/)
    console.log('PASS Communications validation, API identity/CSRF, same-command replay, simulated transport failure, TypeScript syntax and UI wiring (not DB/browser/provider)')
  }finally{global.fetch=originalFetch;if(originalKey===undefined)delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY=originalKey}
})().catch(e=>{console.error(e);process.exitCode=1})
