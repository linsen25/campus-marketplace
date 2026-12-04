import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { validPushEndpoint, validPushSubscription } from '../supabase/functions/_shared/uu-web-push-contract.mjs'
import { runPushBatch } from '../supabase/functions/notification-push-worker/worker.mjs'
const id='00000000-0000-4000-8000-000000000001', lease='00000000-0000-4000-8000-000000000002'
const sub={endpoint:'https://fcm.googleapis.com/fcm/send/test',p256dh:'B'+'A'.repeat(86),auth:'A'.repeat(22)}
assert.equal(validPushSubscription(sub),true)
for (const u of ['http://fcm.googleapis.com/x','https://127.0.0.1/x','https://fcm.googleapis.com.evil.invalid/x','https://fcm.googleapis.com@evil.invalid/x','https://fcm.googleapis.com:8443/x','https://fcm.googleapis.com/x#x','https://fcm.googleapis.com\\@evil.invalid/x','https://fcm.googleapis.com/../x','https://fcm.googleapis.com/x\n','https://fcm.googleapis.com/']) assert.equal(validPushEndpoint(u),false,u)
for (const u of ['https://updates.push.services.mozilla.com/wpush/v2/test','https://web.push.apple.com/QTEST','https://a.notify.windows.com/test']) assert.equal(validPushEndpoint(u),true)
assert.equal(validPushSubscription({...sub,extra:true}),false)
assert.equal(validPushSubscription({...sub,p256dh:'bad'}),false)
console.log('PASS provider endpoint allowlist, canonical HTTPS URL, subscription key shape')
for(const [status,allowed,expected] of [[201,true,'sent'],[404,true,'gone'],[410,true,'gone'],[429,true,'retry'],[503,true,'retry'],[400,true,'permanent'],[null,true,'retry'],[201,false,'skipped']]) {
 let calls=0;let finish
 const rpc=async(name,body)=>{
  if(name==='marketplace_claim_web_push')return [{id,lease,subscription:sub}]
  if(name==='marketplace_authorize_web_push'){assert.deepEqual(body,{p_id:id,p_lease:lease});return allowed}
  if(name==='marketplace_finish_web_push'){finish=body;return true}
  throw new Error('Unknown RPC')
 }
 const stats=await runPushBatch({rpc,send:async(s,p)=>{calls++;assert.deepEqual(s,sub);assert.deepEqual(p,{v:1,deliveryId:id});return status}})
 assert.equal(calls,Number(allowed));assert.equal(finish.p_result,expected);assert.equal(stats[expected],1)
}
let sent=false
await runPushBatch({rpc:async(name)=>name==='marketplace_claim_web_push'?[{id,lease,subscription:{...sub,endpoint:'https://evil.invalid/a'}}]:true,send:async()=>{sent=true}})
assert.equal(sent,false)
console.log('PASS bounded worker authorization, retry, permanent and gone receipt mapping; no actual HTTP delivery')
const listeners={};let target='/home?section=orders&destination=purchases&order='+id,show=[],open=[],allow=true
const sandbox={URL,AbortController,setTimeout,clearTimeout,fetch:async(path,opts)=>{assert.equal(path,'/api/web-push');assert.equal(opts.cache,'no-store');assert.equal(opts.credentials,'same-origin');assert.equal(opts.redirect,'error');return {ok:allow,json:async()=>({target})}},self:{location:{origin:'https://uu.test'},addEventListener:(n,f)=>listeners[n]=f,registration:{showNotification:async(title,options)=>show.push({title,options})},clients:{matchAll:async()=>[],openWindow:async(url)=>open.push(url)}}}
vm.runInNewContext(fs.readFileSync(new URL('../worker/index.js',import.meta.url),'utf8'),sandbox)
async function push(data){let promise;listeners.push({data:{json:()=>data},waitUntil:p=>{promise=p}});await promise}
await push({v:1,deliveryId:id});assert.equal(show.length,1);assert.equal(show[0].options.body,'You have a new update. Open UU to view it.');assert.equal(show[0].options.data.deliveryId,id)
allow=false;await push({v:1,deliveryId:id});assert.equal(show.length,1)
allow=true;target='https://evil.invalid/';await push({v:1,deliveryId:id});assert.equal(show.length,1)
await push({v:1,deliveryId:'invalid'});assert.equal(show.length,1)
let promise;listeners.notificationclick({notification:{data:show[0].options.data,close(){}},waitUntil:p=>{promise=p}});await promise;assert.deepEqual(open,['https://uu.test/home'])
console.log('PASS custom service-worker mocked events: generic text, authorization, safe same-origin fallback')
const config=fs.readFileSync(new URL('../next.config.js',import.meta.url),'utf8');assert.equal((config.match(/url\.pathname === '\/api\/web-push'/g)||[]).length,2)
const settings=fs.readFileSync(new URL('../components/notifications/notification-settings.tsx',import.meta.url),'utf8');assert.match(settings,/state\.owner && !state\.isDemo && <DevicePushSettings key=\{state\.owner\}/)
const device=fs.readFileSync(new URL('../components/notifications/device-push-settings.tsx',import.meta.url),'utf8');assert.match(device,/const subscribing = ctx\.registration\.pushManager\.subscribe\(/);assert.match(device,/const sub = await subscribing/)
console.log('PASS integration source contracts: owner-keyed settings, demo exclusion, direct subscribe gesture, NetworkOnly GET/POST')
