const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const ts = require('typescript')
const root = path.resolve(__dirname, '..')
class ListingApiError extends Error {
  constructor(message, status = 400) { super(message); this.status = status }
}
function load(file, dependencies = {}) {
  const src = fs.readFileSync(path.join(root, file), 'utf8')
  const compiled = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    reportDiagnostics: true,
  })
  assert.equal(compiled.diagnostics.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0)
  const m = { exports: {} }
  new Function('require', 'module', 'exports', compiled.outputText)(name => {
    if (!Object.hasOwn(dependencies, name)) throw Error('Unexpected dependency: ' + name)
    return dependencies[name]
  }, m, m.exports)
  return m.exports
}
const categoryModule = load('lib/notification-category.ts')
const { notificationCategory } = categoryModule
const system = ['shop_trial_activated','shop_membership_access_started','shop_membership_access_upgraded','shop_suspended','shop_reopened','connected_bank_payout_paid','connected_bank_payout_failed','connected_bank_payout_canceled']
const orders = ['order_refund_succeeded','order_refund_failed','order_refund_unresolved','seller_transfer_succeeded','seller_transfer_failed','seller_transfer_unresolved','seller_transfer_reversed','seller_transfer_partially_reversed']
for (const section of ['listing','orders','messages','settings',undefined]) {
  for (const event_type of system) assert.equal(notificationCategory({event_type,destination:{section}}),'system')
  for (const event_type of orders) assert.equal(notificationCategory({event_type,destination:{section}}),'order')
}
for (const [event_type,section,expected] of [['new_message','orders','message'],['price_drop','orders','listing'],['offer_accepted','messages','order'],['misc','orders','order'],['misc','messages','message'],['misc','listing','listing'],['misc','settings','system']])
  assert.equal(notificationCategory({event_type,destination:{section}}),expected)
const calls = []
let rows = [], unreadCount = 1000, rpcError = null, responseOverride
const row = i => ({id:`00000000-0000-4000-8000-${String(i).padStart(12,'0')}`,created_at:'2026-12-01T00:00:00+00:00',read_at:null,event_type:'seller_transfer_succeeded',destination:{section:'settings'}})
const client = {rpc: async (name,params) => {
  calls.push({name,params})
  assert.equal(name,'marketplace_notifications_filtered')
  if (rpcError) return {error:rpcError}
  if (responseOverride !== undefined) return {data:responseOverride,error:null}
  const page = rows.slice(0,50),last=page.at(-1),hasMore=rows.length>50
  return {data:{notifications:page,unreadCount,hasMore,nextCursor:hasMore?{before:last.created_at,beforeId:last.id}:null},error:null}
},from:()=>{throw Error('Fixture must not perform unrelated table reads')}}
let authCalls = 0
const service = load('lib/server/notifications-service.ts', {
  '@/lib/listing-validation':{ListingApiError},
  '@/lib/notification-category':categoryModule,
  '@/lib/notification-navigation':{},
  '@/lib/server/financial-capabilities-service':{requireFinancialEnvironment:()=>{}},
  '@/lib/server/marketplace-auth':{requireMarketplaceUser:async c=>{assert.equal(c,client);authCalls++;return {id:'fixture'}}},
  '@/lib/server/messages-environment':{messageUuid:v=>{if(typeof v!=='string'||! /^[0-9a-f-]{36}$/i.test(v))throw new ListingApiError('Invalid UUID');return v}},
  '@/lib/supabase/server':{createMarketplaceClient:()=>client},
}).createNotificationsService({})
async function main() {
  rows=Array.from({length:51},(_,i)=>row(100-i))
  const first=await service.list(undefined,undefined,'order','unread')
  assert.equal(first.notifications.length,50);assert.equal(first.hasMore,true);assert.equal(first.unreadCount,1000)
  assert.deepEqual(calls,[{name:'marketplace_notifications_filtered',params:{p_before:null,p_before_id:null,p_category:'order',p_status:'unread'}}])
  assert.deepEqual(first.nextCursor,{before:rows[49].created_at,beforeId:rows[49].id})
  rows=[rows[50]]
  const next=await service.list(first.nextCursor.before,first.nextCursor.beforeId,'order','unread')
  assert.equal(next.notifications.length,1);assert.equal(next.hasMore,false);assert.equal(next.nextCursor,null)
  assert.deepEqual(calls[1].params,{p_before:first.nextCursor.before,p_before_id:first.nextCursor.beforeId,p_category:'order',p_status:'unread'})
  rows=Array.from({length:50},(_,i)=>row(100-i))
  const exactly50=await service.list(undefined,undefined,undefined,undefined)
  assert.equal(exactly50.hasMore,false);assert.equal(exactly50.nextCursor,null)
  assert.deepEqual(calls[2].params,{p_before:null,p_before_id:null,p_category:null,p_status:null})
  rows=[]
  assert.equal((await service.list(undefined,undefined,'system','read')).notifications.length,0)
  const count=calls.length
  await assert.rejects(()=>service.list(undefined,undefined,'wrong','read'),e=>e.status===400)
  await assert.rejects(()=>service.list(undefined,undefined,'order','wrong'),e=>e.status===400)
  await assert.rejects(()=>service.list('2026-12-01T00:00:00Z',undefined),e=>e.status===400)
  await assert.rejects(()=>service.list('not-date',row(1).id),e=>e.status===400)
  assert.equal(calls.length,count)
  rpcError={code:'42501'};await assert.rejects(()=>service.list(),e=>e.status===403)
  rpcError=null
  for (const invalid of [{notifications:[],unreadCount:0,hasMore:true,nextCursor:null},{notifications:[],unreadCount:-1,hasMore:false,nextCursor:null},{notifications:[],unreadCount:0,hasMore:false,nextCursor:{before:'bad',beforeId:'bad'}}]) {
    responseOverride=invalid;await assert.rejects(()=>service.list(),e=>e.status===503)
  }
  assert.equal(authCalls,calls.length)
  console.log('PASS notification categories, one-call filtered and unfiltered pages, continuation, exact 50, invalid input, unauthorized and malformed RPC receipts (offline mocks only)')
}
main().catch(error=>{console.error(error);process.exitCode=1})
