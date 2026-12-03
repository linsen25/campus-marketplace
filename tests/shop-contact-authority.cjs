const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const root = path.resolve(__dirname, '..')
const read = p => fs.readFileSync(path.join(root,p),'utf8')
const source = read('lib/server/supabase-messages-repository.ts')
const auth = read('components/auth/auth-modal.tsx')
const hook = read('components/shops/use-contact-shop.ts')
assert.match(auth, /const resumeInPlace\s*=\s*next\.intent === 'contact-seller' \|\| next\.intent === 'contact-shop'/)
assert.match(auth, /if \(resumeInPlace \|\| mode === 'recovery'\)/)
assert.match(auth, /if \(!resumeInPlace\)\s*await router\.push\(marketplaceAuthDestination\(next\.next\)\)/)
assert.match(hook, /if \(pending\.current && pending\.current !== shopId\) pending\.current = null/)
assert.match(hook, /if \(seller && pending\.current === shopId\) void contact\(\)/)
const shopId = 'shop-1'
let user = 'buyer'
let calls = 0
let rpcError = null
const row = {
  id:'thread', subject_kind:'shop', shop_id:shopId, shop_name_snapshot:'Shop',
  shop_username_snapshot:'shop', buyer_id:'buyer', seller_id:'owner', listing_id:null,
  last_message_sequence:0, buyer_last_read_sequence:0, seller_last_read_sequence:0
}
const client = {
  from(table) {
    // The old shortcut would read the existing participant-visible thread
    // before calling the authorization RPC. That is forbidden on Contact Shop.
    if (table === 'conversations') throw Error('Contact Shop bypassed authoritative RPC')
    let proxy
    const result = table === 'profiles' ? {data:{display_name:'Person'},error:null} : {data:[],count:0,error:null}
    proxy = new Proxy({}, {get:(_,key)=>key==='then' ? (resolve,reject)=>Promise.resolve(result).then(resolve,reject) : ()=>proxy})
    return proxy
  },
  async rpc(name,params) {
    calls++
    assert.equal(name,'marketplace_find_or_create_shop_conversation')
    assert.deepEqual(params,{p_shop_id:shopId})
    if (user==='owner') return {data:null,error:{code:'23514'}}
    if (rpcError) return {data:null,error:rpcError}
    return {data:row,error:null}
  }
}
class ListingApiError extends Error { constructor(message,status=400){super(message);this.status=status} }
const m={exports:{}}
new Function('require','module','exports',ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2021}}).outputText)(name=>{
  if(name.endsWith('listing-validation'))return {ListingApiError}
  if(name.endsWith('marketplace-auth'))return {requireMarketplaceUser:async()=>({id:user})}
  if(name.endsWith('messages-environment'))return {requireMessagesEnvironment:()=>{},messageUuid:v=>v}
  if(name.endsWith('supabase/server'))return {createMarketplaceClient:()=>client}
  if(name.endsWith('chat-image-storage'))return {imageSendingEnabled:()=>false}
  return {}
},m,m.exports)
;(async()=>{
  const create=()=>m.exports.createSupabaseMessagesRepository({})
  let repo=create()
  let c=await repo.findOrCreateShop(shopId)
  assert.equal(c.subject.kind,'shop');assert.equal(c.role,'buying');assert.equal(c.id,'thread')
  assert.equal((await repo.findOrCreateShop(shopId)).id,'thread');assert.equal(calls,2)
  user='owner';repo=create()
  await assert.rejects(()=>repo.findOrCreateShop(shopId),e=>e.status===400 && /another publicly available Shop/.test(e.message));assert.equal(calls,3)
  user='buyer';repo=create();rpcError={code:'42501'}
  await assert.rejects(()=>repo.findOrCreateShop(shopId),e=>e.status===403);assert.equal(calls,4)
  rpcError={code:'XX000'}
  await assert.rejects(()=>repo.findOrCreateShop(shopId),e=>e.status===503);assert.equal(calls,5)
  console.log('PASS actual Contact Shop repository routes create/reuse/self-contact/permission/error through authoritative RPC (mock transport); auth resume static contract')
})().catch(e=>{console.error(e);process.exitCode=1})
