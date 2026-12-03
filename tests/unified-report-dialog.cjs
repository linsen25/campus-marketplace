const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const load = (path, deps = {}) => {
  const js = ts.transpileModule(fs.readFileSync(path,'utf8'), {fileName:path,reportDiagnostics:true,compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}})
  assert.equal(js.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0,path)
  const m={exports:{}}
  new Function('require','module','exports',js.outputText)(id=>{assert.ok(Object.hasOwn(deps,id),'unexpected '+id);return deps[id]},m,m.exports)
  return m.exports
}
const contract=load('lib/shop-report.ts')
const id='10000000-0000-4000-8000-000000000001',photo='20000000-0000-4000-8000-000000000002',actor='30000000-0000-4000-8000-000000000003'
let states=[],cursor=0, effects=[], calls=[], fail=true
const jsx=(type,props)=>({type,props:props||{}})
const hooks={useState(initial){const n=cursor++;if(!(n in states))states[n]=initial;return [states[n],v=>{states[n]=typeof v==='function'?v(states[n]):v}]},useRef(initial){const n=cursor++;if(!(n in states))states[n]={current:initial};return states[n]},useEffect(fn){effects.push(fn)}}
const {ReportAction,ReportIconTrigger}=load('components/shops/report-shop-action.tsx',{
 'react':hooks,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},'lucide-react':{Flag:'Flag'},
 '@/components/animata/button/shining-button':{__esModule:true,default:'ShiningButton'},
 '@/components/auth/auth-modal':{useAuthModal:()=>({openAuth(){throw Error('Unexpected auth')}})},
 '@/components/listings/marketplace-session':{useMarketplaceSession:()=>({seller:{id:actor},error:'',loading:false})},
 '@/components/ui/fading-dialog':{FadingDialog:'FadingDialog'},'@/components/ui/dialog-close-button':{DialogCloseButton:'DialogCloseButton'},
 '@/lib/listings-api':{marketplaceRequest:async(path,method,body)=>{calls.push({path,method,body});if(fail)throw Error('Fixture retry');return {reportId:id,outcome:'received'}}},
 '@/lib/shop-report':contract,'./shop-report.module.css':{__esModule:true,default:new Proxy({},{get:(_,k)=>String(k)})},
})
function nodes(n){if(Array.isArray(n))return n.flatMap(nodes);if(n?.type===ReportIconTrigger)return nodes(ReportIconTrigger(n.props));return n&&typeof n==='object'&&n.props?[n,...nodes(n.props.children)]:[]}
function text(n){return Array.isArray(n)?n.map(text).join(' '):typeof n==='string'?n:n&&n.props?text(n.props.children):''}
function get(n,p){const found=nodes(n).find(p);assert.ok(found,'missing JSX node');return found}
const product={kind:'product',targetId:id,name:'Real product',meta:'CA$10.00',image:'/api/listing-media/'+photo,content:'Real description',fields:{title:'Real product',description:'Real description'},photos:['/api/listing-media/'+photo]}
function render(props=product){cursor=0;effects=[];const el=ReportAction(props);return el.type(el.props)}
const reason=(tree,label)=>get(get(tree,n=>n.type==='label'&&text(n).includes(label)),n=>n.type==='input')
const submit=tree=>get(tree,n=>n.type==='ShiningButton'&&n.props.type==='submit')
async function main(){
 for(const [kind,label] of [['product','Report Resale Product'],['product','Report Shop Product'],['seller','Report Seller'],['shop','Report Shop']]){ const tree=render({...product,kind,iconOnly:true,triggerLabel:label}); const trigger=get(tree,n=>n.type==='button'&&n.props['aria-label']===label); assert.equal(text(trigger).trim(),label); assert.equal(trigger.props['data-report-trigger'],'labeled'); assert.equal(trigger.props.disabled,false) }
 const blocked=render({...product,iconOnly:true,triggerLabel:'Report Shop Product',disabled:true,disabledReason:'You cannot report your own product.'});const blockedTrigger=get(blocked,n=>n.type==='button'&&n.props['aria-label']==='Report Shop Product');assert.equal(blockedTrigger.props.disabled,true);assert.equal(blockedTrigger.props.title,'You cannot report your own product.');blockedTrigger.props.onClick();assert(!nodes(render({...product,disabled:true})).some(n=>n.type==='form'));
 let t=render({...product,iconOnly:true});const flag=get(t,n=>n.type==='button'&&n.props['aria-label']==='Report Product');assert.equal(text(flag).trim(),'');flag.props.onClick();t=render({...product,iconOnly:true});assert(text(t).includes('Real product'));assert(submit(t).props.disabled)
 reason(t,'Photo issue').props.onChange();t=render();assert(submit(t).props.disabled);get(t,n=>n.type==='input'&&n.props.name==='report-photo').props.onChange();t=render();assert.equal(submit(t).props.disabled,false)
 get(t,n=>n.type==='form').props.onSubmit({preventDefault(){}});await new Promise(r=>setImmediate(r));t=render();assert(text(t).includes('Fixture retry'));assert.equal(calls[0].body.photoId,photo)
 fail=false;get(t,n=>n.type==='form').props.onSubmit({preventDefault(){}});await new Promise(r=>setImmediate(r));t=render();assert(text(t).includes('Report received'));assert.deepEqual(calls[0].body,calls[1].body)
 for(const [kind,name] of [['shop','Shop logo issue'],['seller','Profile photo issue'],['review','Review comment issue']]){states=[];t=render({...product,kind,photos:[]});get(t,n=>n.type==='ShiningButton').props.onClick();t=render({...product,kind,photos:[]});assert(text(t).includes(name));reason(t,'Other').props.onChange();t=render({...product,kind,photos:[]});assert(submit(t).props.disabled);get(t,n=>n.type==='textarea').props.onChange({target:{value:'A concrete reason'}});t=render({...product,kind,photos:[]});assert.equal(submit(t).props.disabled,false)}
 console.log('PASS Report dialog JSX interaction: four targets, photo selection, Other requirement, error retry and receipt (mock transport, not browser)')
}
main().catch(e=>{console.error(e);process.exitCode=1})
