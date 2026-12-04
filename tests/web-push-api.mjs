import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import * as contract from '../supabase/functions/_shared/uu-web-push-contract.mjs'
const require=createRequire(import.meta.url),ts=require('typescript')
const compiled=ts.transpileModule(fs.readFileSync(new URL('../pages/api/web-push.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
class ApiError extends Error {constructor(message,status=400){super(message);this.status=status}}
const owner='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002'
let auth=true,origin=true,env=true,fail=null,called=[]
const module={exports:{}}
new Function('require','module','exports',compiled)(name=>{
 if(name==='@/lib/listing-validation')return {ListingApiError:ApiError}
 if(name==='@/lib/notification-navigation')return {notificationUiTarget:(d,e)=>d?.section==='orders'?'/home?section=orders':null}
 if(name.includes('uu-web-push-contract'))return contract
 if(name==='@/lib/server/financial-capabilities-service')return {requireFinancialEnvironment(){if(!env)throw new ApiError('environment',503)}}
 if(name==='@/lib/server/marketplace-auth')return {requireMarketplaceUser:async()=>{if(!auth)throw new ApiError('sign in',401);return {id:owner}},requireSameOriginWrite(){if(!origin)throw new ApiError('origin',403)}}
 if(name==='@/lib/supabase/server')return {createMarketplaceClient:()=>({rpc:async(n,p)=>{called.push({n,p});return {error:fail,data:fail?null:n==='marketplace_resolve_web_push'?{eventType:'new_message',destination:{section:'orders'}}:{enabled:true}}}})}
 throw new Error('Unexpected import')
},module,module.exports)
const handler=module.exports.default
async function call(method,body={},query={}){const res={code:0,headers:{},setHeader(k,v){this.headers[k]=v},status(n){this.code=n;return this},json(v){this.body=v;return this}};await handler({method,body,query,headers:{}},res);assert.match(res.headers['Cache-Control'],/no-store/);return res}
const subscription={endpoint:'https://fcm.googleapis.com/fcm/send/test',p256dh:'B'+'A'.repeat(86),auth:'A'.repeat(22)}
process.env.UU_WEB_PUSH_PUBLIC_KEY=subscription.p256dh
assert.equal((await call('GET')).body.publicKey,subscription.p256dh)
assert.equal((await call('POST',{action:'enable',expectedUser:other,subscription})).code,403);assert.equal(called.length,0)
origin=false;assert.equal((await call('POST',{action:'enable',expectedUser:owner,subscription})).code,403);origin=true
assert.equal((await call('POST',{action:'enable',expectedUser:owner,subscription:{...subscription,endpoint:'https://evil.invalid/a'}})).code,400)
assert.equal((await call('POST',{action:'enable',expectedUser:owner,subscription})).code,200);assert.equal(called[0].p.p_expected_user,owner)
fail={code:'23505',message:'private detail'};const c=await call('POST',{action:'enable',expectedUser:owner,subscription});assert.equal(c.code,409);assert.doesNotMatch(JSON.stringify(c.body),/private detail/);fail=null
assert.equal((await call('POST',{action:'resolve',deliveryId:other})).body.target,'/home?section=orders');assert.equal(called.at(-1).p.p_expected_user,owner)
assert.equal((await call('POST',{action:'resolve',deliveryId:other,expectedUser:other})).code,400)
auth=false;assert.equal((await call('GET')).code,401);auth=true;env=false;assert.equal((await call('GET')).code,503)
console.log('PASS real API source with mocked auth and database: no-store, account scope, origin, endpoint validation, conflict and safe target')
