const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');const root=path.resolve(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
function compile(p){const out=ts.transpileModule(read(p),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2019,jsx:ts.JsxEmit.ReactJSX},reportDiagnostics:true});assert.equal(out.diagnostics.filter(x=>x.category===ts.DiagnosticCategory.Error).length,0,p);return out.outputText}
function load(p,deps={}){const module={exports:{}};vm.runInNewContext(compile(p),{module,exports:module.exports,Buffer,require:key=>{assert.ok(key in deps,key);return deps[key]}},{filename:p});return module.exports}
const actor='10000000-0000-4000-8000-000000000001',other='10000000-0000-4000-8000-000000000002',id='20000000-0000-4000-8000-000000000001',action='20000000-0000-4000-8000-000000000002';let allowed=true,calls=[],downloads=0,result={data:{access:{viewerId:actor,platform:true},rows:[],next:null},error:null};
class ListingApiError extends Error{constructor(message,status=400){super(message);this.status=status}}
const deps={'@/lib/shop-report':load('lib/shop-report.ts'),'@/lib/listing-validation':{ListingApiError},'@/lib/server/admin-auth':{requireAdminUser:async()=>{if(!allowed)throw new ListingApiError('Sign in',401);return{id:actor}},requireSameOriginWrite:req=>{if(req.headers['x-marketplace-request']!=='1')throw new ListingApiError('Invalid origin',403)}},'@/lib/supabase/server':{createAdminClient:()=>({rpc:async(name,args)=>{calls.push({name,args});return result}})},'@/lib/server/profile-avatar-repository':{avatarRepository:()=>({client:{storage:{from:bucket=>{assert.equal(bucket,'review-photos');return {download:async()=>{downloads++;return{data:{arrayBuffer:async()=>Buffer.from('RIFF0000WEBP')},error:null}}}}}}})}};
const handler=load('pages/api/admin/reviews.ts',deps).default,photo=load('pages/api/admin/review-photo.ts',deps).default;
async function invoke(fn,method='GET',query={},body=null,header='1'){const res={code:0,body:null,headers:{},setHeader(k,v){this.headers[k]=v},status(c){this.code=c;return this},json(b){this.body=b;return this},send(b){this.body=b;return this}};await fn({method,query,body,headers:{'x-marketplace-request':header}},res);assert.match(res.headers['Cache-Control'],/no-store/);return res}
const directory=load('pages/api/admin/directory.ts',deps).default;
async function main(){
 const access={viewerId:actor,platform:true,reports:true};result={data:{access,kind:'listings',rows:[],next:null},error:null};
 assert.equal((await invoke(directory,'POST')).code,405);allowed=false;assert.equal((await invoke(directory,'GET',{kind:'listings'})).code,401);allowed=true;
 for(const query of [{kind:'bad'},{kind:'listings',search:['a']},{kind:'listings',at:'2026-01-01T00:00:00Z'},{reportId:id,kind:'shops'},{reportId:'bad'},{kind:'users',unexpected:'x'}])assert.equal((await invoke(directory,'GET',query)).code,400);
 assert.equal(calls.length,0);assert.equal((await invoke(directory,'GET',{kind:'listings',search:'item'})).code,200);assert.equal(calls.at(-1).name,'marketplace_admin_directory');assert.equal(calls.at(-1).args.p_search,'item');assert.equal(calls.at(-1).args.p_limit,25);
 result.data.access={...access,viewerId:other};assert.equal((await invoke(directory,'GET',{kind:'listings'})).code,503);result.data.access=access;
 result={data:{access,reportId:id,targetId:action,targetKind:'product',detail:{id:action,description:'Test'}},error:null};assert.equal((await invoke(directory,'GET',{reportId:id})).code,200);assert.equal(calls.at(-1).name,'marketplace_admin_report_target');result.data.detail.id=other;assert.equal((await invoke(directory,'GET',{reportId:id})).code,503);
 result={data:null,error:{code:'42501',message:'private'}};assert.equal((await invoke(directory,'GET',{reportId:id})).code,403);
 const page=read('pages/admin/index.tsx'),component=read('components/admin/admin-directory.tsx');compile('pages/admin/index.tsx');compile('components/admin/admin-directory.tsx');assert.match(page,/isDirectory\(view\) && access.platform/);assert.ok(component.includes('if(!expanded)return'));assert.ok(!component.slice(component.indexOf('export function DirectoryPreview'),component.indexOf('export default function AdminDirectory')).includes('marketplaceRequest'));
 const md=load('lib/admin-moderation-directory.ts',{'@/lib/shop-report':deps['@/lib/shop-report']});
 const selector=load('pages/api/admin/moderation-reports.ts',{...deps,'@/lib/admin-moderation-directory':md}).default;
 const fullAccess={...access,role:'administrator',audit:true};const query={targetKind:'product',targetId:action};const row={id,targetKind:'product',targetId:action,status:'upheld',reason:'other',decidedAt:'2026-12-01T00:00:00Z'};
 result={data:{access:fullAccess,targetKind:'product',targetId:action,rows:[row],next:null},error:null};
 assert.equal((await invoke(selector,'GET',query)).code,200);assert.equal(calls.at(-1).name,'marketplace_admin_moderation_reports');assert.equal(calls.at(-1).args.p_target_id,action);
 for(const bad of [{...row,targetId:other},{...row,targetKind:'shop'},{...row,status:'pending'}]){result.data.rows=[bad];assert.equal((await invoke(selector,'GET',query)).code,503)}
 result.data.rows=[row];result.data.access={...fullAccess,viewerId:other};assert.equal((await invoke(selector,'GET',query)).code,503);result.data.access={...fullAccess,reports:false};assert.equal((await invoke(selector,'GET',query)).code,503);
 assert.equal((await invoke(selector,'GET',{...query,id})).code,400);assert.equal((await invoke(selector,'POST',query)).code,405);
 result={data:null,error:{code:'42501'}};assert.equal((await invoke(selector,'GET',query)).code,403);
 const listing=load('pages/api/admin/listing-moderation.ts',{...deps,'@/lib/admin-listing-moderation':load('lib/admin-listing-moderation.ts',{'@/lib/shop-report':deps['@/lib/shop-report']})}).default;
 result={data:{reportId:id,listingId:other,status:'active',canRemove:true,canRestore:false,blockReason:null,removedAt:null,restoredAt:null},error:null};
 const before=calls.length;assert.equal((await invoke(listing,'POST',{reportId:id,targetId:action},{viewerId:actor,actionId:id,action:'remove',reason:'fixture'})).code,409);assert.equal(calls.length,before+1);assert.equal(calls.at(-1).name,'marketplace_admin_listing_moderation_status');
 compile('components/admin/admin-directory-moderation.tsx');
 console.log('PASS target-bound report selector and wrong-target write rejection (API mocks, not database/browser)');
 console.log('PASS compact directory API mock, validation, viewer and report binding, preview isolation (not browser)');
}main().catch(e=>{console.error(e);process.exitCode=1})
