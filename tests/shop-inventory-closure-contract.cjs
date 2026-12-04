// Actual TypeScript modules + mocked transport and render callback; no DB/browser.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const root = path.resolve(__dirname,'..')
const read = rel => fs.readFileSync(path.join(root,rel),'utf8')
function load(rel,deps) {
  const t = ts.transpileModule(read(rel), {fileName:rel,reportDiagnostics:true,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}})
  assert.equal(t.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0,rel)
  const m={exports:{}}
  new Function('require','module','exports',t.outputText)(id=>{assert.ok(Object.hasOwn(deps,id),id);return deps[id]},m,m.exports)
  return m.exports
}
class ListingApiError extends Error {constructor(message,status=400){super(message);this.status=status}}
const good={onHandQuantity:1,reservedQuantity:0,availableQuantity:1,lowStockThreshold:0,revision:7,updatedAt:'2026-12-03T00:00:00Z',listingStatus:'available'}
let result={data:good,error:null},calls=[]
const repo=load('lib/server/shop-inventory-repository.ts',{
  '@/lib/listing-validation':{ListingApiError},
  '@/lib/server/marketplace-auth':{requireMarketplaceUser:async()=>{}},
  '@/lib/supabase/server':{createMarketplaceClient:()=>({rpc:async(...args)=>{calls.push(args);return result}})},
})
const old={...good};delete old.listingStatus
assert.deepEqual(repo.projectShopInventory(good),good)
assert.deepEqual(repo.projectShopInventory(old),old)
assert.throws(()=>repo.projectShopInventory({...good,listingStatus:'unknown'}),e=>e.status===503)
assert.throws(()=>repo.projectShopInventory({...good,availableQuantity:2}),e=>e.status===503)
assert.throws(()=>repo.projectShopInventory({...good,updatedAt:'not date'}),e=>e.status===503)
const product='00000000-0000-4000-8000-000000000001',change={actionId:'00000000-0000-4000-8000-000000000002',delta:1,expectedRevision:6}
const api=load('lib/shop-inventory-api.ts',{'@/lib/listings-api':{marketplaceRequest:async()=>good}})
let http={ok:true,status:200,json:async()=>good}
global.fetch=async (url,opts)=>{assert.equal(opts.method,'PATCH');assert.deepEqual(JSON.parse(opts.body),change);return http}
async function main(){
  const r=repo.createShopInventoryRepository({})
  assert.deepEqual(await r.adjust(product,change),good)
  assert.deepEqual(calls.at(-1),['marketplace_shop_inventory',{p_listing_id:product,p_change:change}])
  for(const [code,status] of [['23505',409],['40001',409],['42501',403],['23514',400],['XX000',503]]){
    result={data:null,error:{code,message:'fixture'}}
    await assert.rejects(()=>r.adjust(product,change),e=>e.status===status)
  }
  assert.deepEqual(await api.adjustShopInventory(product,change),good)
  http={ok:false,status:409,json:async()=>({error:'Conflict'})}
  await assert.rejects(()=>api.adjustShopInventory(product,change),e=>e.status===409)
  http={ok:true,status:200,json:async()=>({...good,listingStatus:'unknown'})}
  await assert.rejects(()=>api.adjustShopInventory(product,change),/receipt/)
  // Execute the exact callback in the actual JSX using TypeScript AST extraction.
  const rel='components/listings/home-listings.tsx',source=read(rel)
  const ast=ts.createSourceFile(rel,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX)
  let callbacks=[]
  function visit(n){
    if(ts.isJsxSelfClosingElement(n)&&n.tagName.getText(ast)==='ProductInventoryDialog'){
      for(const attr of n.attributes.properties)if(ts.isJsxAttribute(attr)&&attr.name.getText(ast)==='onSaved')callbacks.push(attr.initializer.expression.getText(ast))
    }
    ts.forEachChild(n,visit)
  }
  visit(ast);assert.equal(callbacks.length,1)
  const cb=ts.transpileModule('const cb='+callbacks[0],{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText
  let items=[{id:product,status:'sold',inventoryStatus:'out_of_stock'},{id:'other',status:'sold'}],events=[]
  const version={current:2}
  const call=new Function('version','setItems','inventoryProduct','window',cb+'\nreturn cb;')(version,fn=>items=fn(items),{id:product},{dispatchEvent:e=>events.push(e.type)})
  call(good);assert.equal(items[0].status,'available');assert.equal(items[0].inventoryStatus,'in_stock');assert.equal(items[1].status,'sold');assert.equal(version.current,3);assert.deepEqual(events,['marketplace-listings-changed'])
  call(old);assert.equal(items[0].status,'available')
  const listingRepo=read('lib/server/supabase-listings-repository.ts');assert.match(listingRepo,/status: inventory\.listingStatus \?\? listing\.status/);assert.match(listingRepo,/inventory:\s*listing\.inventory\s*\?\s*\{\s*\.\.\.listing\.inventory,\s*listingStatus:\s*'sold' as const\s*\}/)
  console.log('PASS actual inventory projection/API error mapping, old-shape compatibility, authoritative status callback and owner inventory retention contract (mock transport)')
}
main().catch(e=>{console.error(e.stack||e);process.exitCode=1})
