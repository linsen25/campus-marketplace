const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const ts = require(process.env.UU_TEST_TYPESCRIPT || 'typescript')
const root = path.resolve(__dirname, '..')
const cache = new Map()
function load(rel) {
  if (cache.has(rel)) return cache.get(rel)
  const filename = path.join(root, rel)
  const out = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},reportDiagnostics:true})
  assert.equal(out.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0)
  const m = new Module(filename,module); m.filename=filename; m.paths=Module._nodeModulePaths(path.dirname(filename))
  const req = m.require.bind(m)
  m.require = name => name === './content-safety-decision' ? load('lib/server/content-safety-decision.ts') : req(name)
  m._compile(out.outputText,filename);cache.set(rel,m.exports);return m.exports
}
const {moderatePublicContent}=load('lib/server/content-safety-openai.ts')
const {digestContent,policyVersion,evaluate}=load('lib/server/content-safety-decision.ts')
const text='Synthetic blue desk lamp for sale.'
const subject={ownerId:'synthetic-user',subjectId:'synthetic-listing',surface:'listing_text',digest:digestContent(Buffer.from(text))}
const cats=['harassment','harassment/threatening','hate','hate/threatening','illicit','illicit/violent','self-harm','self-harm/intent','self-harm/instructions','sexual','sexual/minors','violence','violence/graphic']
const make=(kind='text')=>({model:'omni-moderation-2024-09-26',results:[{flagged:false,categories:Object.fromEntries(cats.map(k=>[k,false])),category_scores:Object.fromEntries(cats.map(k=>[k,0])),category_applied_input_types:Object.fromEntries(cats.map(k=>[k,[kind]]))}]})
let count=0, calls=0
const check=(name,actual,expected)=>{assert.equal(actual,expected,name);count++;console.log('PASS '+name)}
const options=(body=make(),status=200)=>({apiKey:'synthetic-key',now:()=>1000,fetcher:async(url,init)=>{calls++;assert.equal(url,'https://api.openai.com/v1/moderations');assert.equal(init.redirect,'error');assert.equal(init.headers.Authorization,'Bearer synthetic-key');assert.equal(JSON.parse(init.body).model,'omni-moderation-latest');return new Response(JSON.stringify(body),{status})}})
async function main(){
const t={kind:'text',text}; const run=(opts, s=subject,c=t,triage=[])=>moderatePublicContent(s,c,triage,opts)
let r=await run(options());check('valid text response',r.evidence.status,'allow');check('subject digest bound',r.evidence.digest,subject.digest)
check('provider alone cannot publish listing',evaluate(subject,[r.evidence],1000).status,'review')
check('combined valid evidence',evaluate(subject,[r.evidence,{...r.evidence,check:'platform_rules'}],1000).status,'allow')
let n=calls;check('private message prohibited',(await run(options(),{...subject,surface:'private_message'})).code,'invalid_text');check('private message no send',calls,n)
check('modified text denied',(await run(options(),subject,{kind:'text',text:text+' changed'})).code,'invalid_text');check('changed text no send',calls,n)
check('missing key',(await run({...options(),apiKey:''})).code,'not_configured');check('missing key no send',calls,n)
let flagged=make();flagged.results[0].categories.harassment=true;check('category flag overrides false aggregate',(await run(options(flagged))).evidence.status,'review')
flagged=make();flagged.results[0].flagged=true;check('aggregate flag routes to review',(await run(options(flagged))).evidence.status,'review')
check('rate limit',(await run(options({},429))).code,'rate_limited');check('server failure',(await run(options({},503))).evidence.status,'unavailable');check('malformed JSON shape',(await run(options({results:[]}))).evidence.status,'unavailable')
let broken=make();delete broken.results[0].categories.violence;check('missing category',(await run(options(broken))).evidence.status,'unavailable')
broken=make();broken.results[0].category_applied_input_types.violence=[];check('partial modality',(await run(options(broken))).code,'unsupported_input');
broken=make('image');check('wrong modality',(await run(options(broken))).code,'unsupported_input')
check('network exception',(await run({...options(),fetcher:async()=>{throw new Error('private details')}})).code,'provider_unavailable')
check('timeout',(await run({...options(),timeoutMs:5,fetcher:async(url,init)=>new Promise((resolve,reject)=>init.signal.addEventListener('abort',()=>reject(new Error('aborted')),{once:true}))})).code,'provider_timeout')
// A synthetic 1x1 PNG, never a real user's photo.
const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lWQAAAAASUVORK5CYII=','base64');const im={kind:'image',mime:'image/png',bytes};const si={...subject,surface:'listing_image',digest:digestContent(bytes)}
const tr={...si,policy:policyVersion,check:'image_safety_triage',status:'allow',expiresAt:2000}
n=calls;check('image without triage',(await run(options(make('image')),si,im)).code,'image_triage_required');check('image without triage no send',calls,n)
check('image rejected by triage',(await run(options(make('image')),si,im,[{...tr,status:'reject'}])).code,'image_triage_required');check('suspected image no send',calls,n)
check('stale triage',(await run(options(make('image')),si,im,[{...tr,expiresAt:999}])).code,'image_triage_required')
check('other owner triage',(await run(options(make('image')),si,im,[{...tr,ownerId:'other'}])).code,'image_triage_required')
check('ambiguous triage',(await run(options(make('image')),si,im,[tr,tr])).code,'image_triage_required')
check('wrong image MIME',(await run(options(make('image')),si,{...im,mime:'image/jpeg'},[tr])).code,'invalid_image');check('invalid image no send',calls,n)
check('live image transport disabled',(await run({apiKey:'synthetic-key',now:()=>1000},si,im,[tr])).code,'image_transport_not_enabled');
r=await run(options(make('image')),si,im,[tr]);check('trusted triage allows synthetic image scan',r.evidence.status,'allow');check('image provider and triage not enough for listing',evaluate(si,[r.evidence,tr],1000).status,'review')
console.log(`PASS ${count} offline adapter assertions; all provider responses mocked; no network or DB`)
}
main().catch(err=>{console.error(err);process.exitCode=1})
