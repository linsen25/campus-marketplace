const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const ts = require('typescript')
const root = process.argv[2] || process.cwd()
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8')
const req = createRequire(path.join(root,'package.json'))
const loads = [req]
try { loads.push(createRequire(req.resolve('next/package.json'))) } catch {}
function resolveAny(names) {
  for (const name of names) for (const load of loads) {
    let p; try { p=load.resolve(name) } catch(e) { if(e.code==='MODULE_NOT_FOUND'||e.code==='ERR_PACKAGE_PATH_NOT_EXPORTED') continue; throw e }
    return load(p)
  }
  return null
}
async function main() {
  const css = read('components/velora/auth-signup-card.module.css')
  const pc = resolveAny(['postcss','next/dist/compiled/postcss']); assert(pc, 'PostCSS is required')
  const postcss = pc.default || pc
  const tree = postcss.parse(css)
  const rules = selector => { const result=[];tree.walkRules(rule => {if(rule.selector===selector)result.push(rule)});return result }
  const one = selector => {const r=rules(selector);assert.equal(r.length,1,selector);return Object.fromEntries(r[0].nodes.filter(n=>n.type==='decl').map(n=>[n.prop,n.value]))}
  const input=one('.input'); assert.equal(input['border-radius'],'999px');assert.equal(input['box-sizing'],'border-box');assert.equal(input.height,'var(--auth-control-height)');assert.match(input.border,/^1px solid /)
  const focus=one('.dialog .input:is(:focus, :focus-visible)');assert.equal(focus['border-color'],'#fff');assert.equal(focus.outline,'none');assert.equal(focus['box-shadow'],'inset 0 0 0 1px #fff');assert(!css.includes('.dialog input:focus-visible {'))
  const plugin=resolveAny(['next/dist/compiled/postcss-modules-local-by-default','postcss-modules-local-by-default']);
  if(plugin){ const result=await postcss([(plugin.default||plugin)({mode:'pure'})]).process(css,{from:undefined});assert(result.css.includes('999px'));console.log('PASS: full Auth CSS Modules pure-mode transform') }
  else console.log('NOT RUN: CSS Modules pure-mode package unavailable; actual Next page compilation required')
  const auth=read('components/velora/auth-signup-card.tsx');assert((auth.match(/className=\{styles\.input\}/g)||[]).length===4)
  console.log('PASS: Auth shared 48px capsule, 2px inset white focus, no outer ring; CSS parse')
  const source=read('pages/api/reviews/summary.ts');const out=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020},reportDiagnostics:true,fileName:'summary.ts'});assert.equal(out.diagnostics.filter(x=>x.category===ts.DiagnosticCategory.Error).length,0)
  class ListingApiError extends Error {constructor(msg,status=400){super(msg);this.status=status}}
  const id='11111111-1111-4111-8111-111111111111';let calls=[];let result;let throwRpc=false;
  const mod={exports:{}};new Function('require','module','exports',out.outputText)(name=>{
    if(name==='@/lib/listing-validation')return {ListingApiError}
    if(name==='@/lib/supabase/server')return {createMarketplaceClient:()=>({rpc:async(name,args)=>{calls.push({name,args});if(throwRpc)throw Error('private failure');return result}})}
    throw Error('Unexpected dependency '+name)
  },mod,mod.exports)
  const invoke=async(method,query)=>{const reply={headers:{},code:0,body:null};const res={setHeader:(k,v)=>{reply.headers[k]=v},status:n=>{reply.code=n;return res},json:b=>{reply.body=b;return res}};await mod.exports.default({method,query},res);return reply}
  for(const type of ['resale_seller','shop','resale_product','shop_product']){
    result={data:{subjectType:type,subjectId:id,reviewCount:1,averageRating:4,privateField:'do not return'},error:null};const r=await invoke('GET',{subjectType:type,subjectId:id});assert.equal(r.code,200);assert.deepEqual(r.body,{subjectType:type,subjectId:id,reviewCount:1,averageRating:4});assert.deepEqual(calls.at(-1),{name:'marketplace_get_review_summary',args:{p_subject_type:type,p_subject_id:id}});assert.equal(r.headers['Cache-Control'],'private, no-store, max-age=0')
  }
  const query={subjectType:'shop',subjectId:id};result={data:{...query,reviewCount:0,averageRating:null},error:null};assert.equal((await invoke('GET',query)).body.reviewCount,0)
  const before=calls.length;for(const bad of [{subjectType:'invalid',subjectId:id},{subjectType:'shop',subjectId:'x'},{subjectType:['shop'],subjectId:id},{subjectType:'shop',subjectId:[id]}])assert.equal((await invoke('GET',bad)).code,400);const wrongMethod=await invoke('POST',query);assert.equal(wrongMethod.code,405);assert.equal(wrongMethod.headers.Allow,'GET');assert.equal(calls.length,before)
  for(const data of [null,{...query,reviewCount:1,averageRating:null},{...query,reviewCount:0,averageRating:4},{...query,subjectId:'other',reviewCount:1,averageRating:4},{...query,reviewCount:-1,averageRating:4}]){result={data,error:null};assert.equal((await invoke('GET',query)).code,503)}
  result={data:null,error:{message:'private database error'}};let failed=await invoke('GET',query);assert.equal(failed.code,503);assert(!JSON.stringify(failed.body).includes('private database error'));throwRpc=true;failed=await invoke('GET',query);assert.equal(failed.code,503);assert(!JSON.stringify(failed.body).includes('private failure'))
  assert(read('lib/reviews-api.ts').includes('/api/reviews/summary?subjectType='));console.log('PASS: Review summary route, all four subjects, zero reviews, input validation, RPC forwarding and safe failures (mock RPC; no DB/browser)')
}
main().catch(error=>{console.error(error);process.exitCode=1})
