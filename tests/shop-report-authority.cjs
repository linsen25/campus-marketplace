const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const root = path.resolve(__dirname, '..')
const read = p => fs.readFileSync(path.join(root, p), 'utf8')
function load(p, deps = {}) {
  const source = ts.transpileModule(read(p), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2019,jsx:ts.JsxEmit.ReactJSX},reportDiagnostics:true})
  assert.equal(source.diagnostics.filter(x=>x.category===ts.DiagnosticCategory.Error).length,0,p)
  const module = {exports:{}}
  vm.runInNewContext(source.outputText,{module,exports:module.exports,require:key=>{assert.ok(key in deps, 'unexpected import '+key);return deps[key]},Array,Object,Error,Boolean,RegExp,JSON}, {filename:p})
  return module.exports
}
const contract = load('lib/shop-report.ts')
const uuid = '10000000-0000-4000-8000-000000000001'
const aid = '20000000-0000-4000-8000-000000000001'
const request = {targetKind:'shop',targetId:uuid,actionId:aid,reason:'fraud',details:'test',photoId:null}
class ListingApiError extends Error {constructor(message,status=400){super(message);this.status=status}}
let calls=[], authorized=true, rpcResult={data:{reportId:uuid,outcome:'received'},error:null}
const deps = {
  '@/lib/shop-report':contract,
  '@/lib/server/report-image-evidence':{captureReportImage:async()=> 'saved'},
  '@/lib/listing-validation':{ListingApiError},
  '@/lib/server/marketplace-auth':{
    requireMarketplaceUser:async()=>{if(!authorized)throw new ListingApiError('Log in',401);return {id:uuid}},
    requireSameOriginWrite:req=>{if(req.headers['x-marketplace-request']!=='1')throw new ListingApiError('Forbidden',403)},
  },
  '@/lib/supabase/server':{createMarketplaceClient:()=>({rpc:async(name,args)=>{calls.push({name,args});return rpcResult}})},
}
const submit = load('pages/api/shop/report.ts',deps).default
const moderation = load('pages/api/shop/report-moderation.ts',deps).default
async function invoke(handler,method,body,header='1',query={}) {
  const res={code:0,body:null,setHeader(){},status(code){this.code=code;return this},json(body){this.body=body;return this}}
  await handler({method,body,query,headers:{'x-marketplace-request':header}},res)
  return res
}
async function main(){
  assert.equal((await invoke(submit,'GET',request)).code,405)
  assert.equal((await invoke(submit,'POST',request,'0')).code,403)
  authorized=false;assert.equal((await invoke(submit,'POST',request)).code,401);authorized=true
  for(const body of [{...request,reason:'unknown'},{...request,details:'a'.repeat(1001)},{...request,reporterId:uuid},{...request,targetId:'invalid'},{...request,targetKind:'unknown'},{...request,targetKind:'product',reason:'photo'},{...request,reason:'other',details:'   '},{...request,photoId:uuid}])assert.equal((await invoke(submit,'POST',body)).code,400)
  assert.equal(calls.length,0)
  assert.equal((await invoke(submit,'POST',request)).code,200)
  assert.equal(calls[0].name,'marketplace_submit_content_report')
  assert.equal(calls[0].args.p_action_id,aid)
  rpcResult={data:{reportId:uuid,outcome:'already_pending'},error:null};assert.equal((await invoke(submit,'POST',request)).body.outcome,'already_pending')
  for(const [code,status,message] of [['42501',403,''],['23514',400,''],['23505',409,''],['P0001',429,'Report limit reached.'],['XX000',503,'secret not exposed']]){
    rpcResult={data:null,error:{code,message}};const res=await invoke(submit,'POST',request);assert.equal(res.code,status);assert.ok(!JSON.stringify(res.body).includes('secret not exposed'))
  }
  rpcResult={data:{outcome:'received'},error:null};assert.equal((await invoke(submit,'POST',request)).code,503)
  rpcResult={data:null,error:{code:'42501'}};assert.equal((await invoke(moderation,'GET',null)).code,403)
  rpcResult={data:[],error:null};assert.equal((await invoke(moderation,'GET',null,'1',{status:'pending'})).code,200)
  assert.equal(calls.at(-1).name,'marketplace_list_content_reports')
  assert.equal((await invoke(moderation,'POST',{reportId:uuid,decision:'upheld',note:''})).code,400)
  rpcResult={data:{reportId:uuid,status:'upheld'},error:null};assert.equal((await invoke(moderation,'POST',{reportId:uuid,decision:'upheld',note:'evidence'})).code,200)
  assert.equal(calls.at(-1).name,'marketplace_decide_content_report')
  assert.match(read('components/shops/shop-page.tsx'), /<ReportAction kind="shop"/);assert.match(read('components/shops/shop-page.tsx'), /<ReportAction kind="seller"/);assert.match(read('components/listings/published-listing-card.tsx'), /<ReportAction kind="product"/);assert.match(read('components/reviews/review-card.tsx'), /<ReportAction kind="review"/)
  assert.match(read('components/shops/shop-page.tsx'), /const canContact = !resale && !session\.loading && !ownShop && Boolean\(shop\.id\)/)
  assert.match(read('components/auth/auth-modal.tsx'), /next\.intent === 'report-shop'/)
  assert.match(read('components/shops/report-shop-action.tsx'), /variant="red"/)
  assert.match(read('components/shops/report-shop-action.tsx'), /<FadingDialog/)
  assert.match(read('components/shops/report-shop-action.tsx'), /actionId\.current/)
  rpcResult={data:{reportId:uuid,outcome:'received'},error:null};for(const [kind,reason,photoId] of [['seller','avatar',null],['product','photo',uuid],['review','comment',null],['review','photo',uuid]]) { const res=await invoke(submit,'POST',{...request,targetKind:kind,reason,photoId}); assert.equal(res.code,200);assert.equal(calls.at(-1).args.p_target_kind,kind);assert.equal(calls.at(-1).args.p_photo_id,photoId) }
  assert.equal(contract.reportPhotoId('product',uuid,'/api/listing-media/'+aid),aid)
  assert.equal(contract.reportPhotoId('review',uuid,'/api/reviews/photos/'+aid+'?reviewId='+uuid),aid)
  assert.equal(contract.reportPhotoId('review',uuid,'/api/reviews/photos/'+aid+'?reviewId='+aid),null)
  assert.equal(contract.reportPhotoId('product',uuid,'https://example.com/api/listing-media/'+aid),null)
  console.log('PASS unified Report API mock transport, validation, authorization mapping, idempotency receipt and UI static contract')
}
main().catch(e=>{console.error(e);process.exitCode=1})
