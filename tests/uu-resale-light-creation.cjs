// Render the actual ListingForm with local hook/component doubles. No provider, network or DOM.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),ts=require('typescript')
let current, loading=false
const jsx=(type,props)=>({type,props:props||{}})
const react={
 useState(initial){const c=current,i=c.index++;if(!(i in c.slots))c.slots[i]=typeof initial==='function'?initial():initial;return[c.slots[i],v=>{c.slots[i]=typeof v==='function'?v(c.slots[i]):v}]},
 useRef(initial){const c=current,i=c.index++;if(!(i in c.slots))c.slots[i]={current:initial};return c.slots[i]},
 useMemo(fn){return fn()},useCallback(fn){return fn},useEffect(fn){current.effects?.push(fn)},
}
function useForm({defaultValues}){
 if(current.form)return current.form
 let values={...defaultValues}, validators={}; const errors={}
 const f={control:null,formState:{errors},getValues(name){return name?values[name]:{...values}},reset(v){values={...v}},setValue(k,v){values[k]=v},register(name,opts){if(opts?.validate)validators[name]=opts.validate;return{name}},clearErrors(name){for(const key of Array.isArray(name)?name:[name])delete errors[key]},setError(name,error){errors[name]=error},getFieldState(name){return{error:errors[name]}},async trigger(names){let valid=true;for(const name of names){const result=validators[name]?.(values[name]);if(result!==undefined&&result!==true){errors[name]={message:result};valid=false}else delete errors[name]}return valid}}
 f.control=f;current.form=f;return f
}
const forbidden=()=>{throw Error('Unexpected provider or publication call')}
const component=(n)=>new Proxy({__esModule:true,default:path.basename(n).replace(/(^|-)([a-z])/g,(_,p,c)=>c.toUpperCase())},{get(o,k){return k in o?o[k]:String(k)}})
const cache=new Map()
function load(file){if(cache.has(file))return cache.get(file).exports;const m={exports:{}};cache.set(file,m);const t=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true},reportDiagnostics:true});assert(!t.diagnostics.some(d=>d.category===ts.DiagnosticCategory.Error),file);new Function('require','module','exports',t.outputText)(n=>{
 if(n==='react')return react;if(n==='react-dom')return{createPortal:tree=>tree};if(n==='react/jsx-runtime')return{jsx,jsxs:jsx,Fragment:'Fragment'};
 if(n==='react-hook-form')return{useForm,useWatch:({control})=>control.getValues(),FormProvider:'FormProvider'};
 if(n.endsWith('.css'))return new Proxy({__esModule:true},{get:(o,k)=>k==='__esModule'?true:k==='default'?new Proxy({}, {get:(_,key)=>String(key)}):String(k)});
 if(n==='./marketplace-session')return{useMarketplaceSession:()=>({seller:{id:'fixture',displayName:'Fixture'},loading})};
 if(n==='@/lib/listings-api'||n==='@/lib/listing-publication')return new Proxy({}, {get:()=>forbidden});
 if(n.startsWith('@/lib/')||n.startsWith('@/utils/'))return load(n.slice(2)+'.ts');
 if(n.startsWith('@/components/')||n.startsWith('./')||n==='lucide-react'||n==='framer-motion')return component(n);
 return require(n)
 },m,m.exports);return m.exports}
function nodes(tree,predicate,out=[]){if(Array.isArray(tree))for(const child of tree)nodes(child,predicate,out);else if(tree&&typeof tree==='object'&&tree.props){if(predicate(tree))out.push(tree);nodes(tree.props.children,predicate,out)}return out}
function text(tree){if(Array.isArray(tree))return tree.map(text).join('');if(typeof tree==='string')return tree;return tree?.props?text(tree.props.children):''}
const {ListingForm}=load('components/listings/listing-form.tsx')
const canonical={street:'10 Fixture Road',streetNumber:'10',streetName:'Fixture Road',city:'Fixture City',provinceCode:'ON',postalCode:'N6A 1A1',countryCode:'CA'}
;(async()=>{for(const mode of ['resale','shop']){
 const loadingContext={index:0,slots:[]};loading=true;current=loadingContext;const skeleton=ListingForm({mode,presentation:'sheet',previewOnly:true});current=null;loading=false;assert(nodes(skeleton,n=>n.props['data-listing-photos-loading']==='true').length===1);
 const c={index:0,slots:[]};let wizard,step;function render(){current=c;c.index=0;const tree=ListingForm({mode,presentation:'sheet',previewOnly:true});current=null;wizard=nodes(tree,n=>n.type==='MultiStepForm')[0];assert(wizard);step=wizard.props.steps[2].content;return wizard}
 render();assert.equal(wizard.props.buttonVariant,mode==='shop'?'green':'purple');assert(!nodes(wizard.props.steps[1].content,n=>n.props.className==='resaleIllustrationDetails').length);assert(!nodes(step,n=>n.props.className==='resaleIllustrationFulfillment').length);const photoStep=wizard.props.steps[0].content;const ordered=nodes(photoStep,n=>n.props['data-selected-photos']||n.type==='FileDrop');assert.equal(ordered.length,2);assert.equal(ordered[0].type,'div');assert.equal(nodes(photoStep,n=>n.props['aria-label']==='Selected product photos, six slots')[0].props.children.length,6)
 // A genuine invalid campus response is displayed, but is not a Delivery error.
 const meeting=nodes(step,n=>n.type==='MeetingLocationInput'&&n.props.label==='Place')[0];assert(meeting);meeting.props.onSelect({placeId:'FixturePlace123',displayName:'Fixture outside campus'});render();
 const savedFetch=global.fetch;global.fetch=async()=>({ok:true,json:async()=>({valid:false})});
 try { assert.equal(await wizard.props.onContinue(2),false);render();assert(text(step).includes('outside the Western University campus')); } finally { global.fetch=savedFetch; }
 nodes(step,n=>n.type==='SegmentedControl'&&n.props.ariaLabel==='Preferred fulfillment')[0].props.onChange('DELIVERY');render();
 assert(!text(step).includes('outside the Western University campus'));assert.equal(c.form.formState.errors.meetingLocation,undefined);
 nodes(step,n=>n.type==='GlideSelect'&&n.props.ariaLabel==='Preferred delivery method')[0].props.onChange('courier');render();
 function field(label){const row=nodes(step,n=>n.type==='label'&&text(n).trim()===label)[0];assert(row,'missing '+label);return nodes(row,n=>n.type==='input')[0].props}
 function search(){return nodes(step,n=>n.type==='MeetingLocationInput'&&n.props.purpose==='delivery')[0].props}
 for(const label of ['Postal code','Province / territory','City']){assert.equal(field(label).value,'');assert(field(label).readOnly)}
 assert(field('Unit (Optional)').disabled);assert(!search().required);assert(await wizard.props.onContinue(2));
 search().onChange('unverified');render();assert.equal(await wizard.props.onContinue(2),false);render();
 search().onSelect({placeId:'FixturePlace123',deliveryAddress:canonical});render();assert.equal(search().value,'10 Fixture Road');assert(!text(step).includes('Street number'));assert(!text(step).includes('Street name'));assert.equal(field('City').value,'Fixture City');assert.equal(field('Province / territory').value,'ON');assert.equal(field('Postal code').value,'N6A 1A1');assert(!text(step).includes('Shared postal area'));assert(!field('Unit (Optional)').disabled);field('Unit (Optional)').onChange({target:{value:'203'}});render();assert.equal(c.form.getValues('preferredDestination').unit,'203');assert(await wizard.props.onContinue(2));render();
 const clear=nodes(step,n=>n.type==='ShiningButton'&&text(n)==='Clear destination')[0];assert(clear);assert.equal(clear.props.widthMode,'full');clear.props.onClick();render();assert.equal(c.form.getValues('preferredDestination'),null);assert.equal(search().value,'');assert.equal(field('Postal code').value,'');assert(field('Unit (Optional)').disabled);assert(await wizard.props.onContinue(2));
 }
 for(const mode of ['resale','shop']){
  const c={index:0,slots:[],effects:[]};let guard,closed=0;const host={current:{querySelector:()=>({focus(){}})}};
  function renderMenu(){current=c;c.index=0;c.effects=[];const tree=ListingForm({mode,presentation:'sheet',previewOnly:true,closeMenuHost:host,onGuardChange:value=>{guard=value}});current=null;c.effects[c.effects.length-1]();return tree}
  let tree=renderMenu();assert(guard);guard(()=>closed++,true);tree=renderMenu();let menu=nodes(tree,n=>n.props['aria-label']==='Discard listing draft?')[0];assert(menu);assert(!nodes(tree,n=>n.type==='ListingConfirmation').length);nodes(menu,n=>n.type==='button'&&text(n)==='Cancel')[0].props.onClick();tree=renderMenu();assert(!nodes(tree,n=>n.props['aria-label']==='Discard listing draft?').length);assert.equal(closed,0);guard(()=>closed++,true);tree=renderMenu();menu=nodes(tree,n=>n.props['aria-label']==='Discard listing draft?')[0];assert(menu);await nodes(menu,n=>n.type==='button'&&text(n)==='Discard')[0].props.onClick();assert.equal(closed,1);assert(!nodes(renderMenu(),n=>n.props['aria-label']==='Discard listing draft?').length)
 }
 const liveShop={index:0,slots:[]};current=liveShop;const liveTree=ListingForm({mode:'shop',presentation:'sheet',previewOnly:false});current=null;const liveWizard=nodes(liveTree,n=>n.type==='MultiStepForm')[0];assert(liveWizard);assert(text(liveWizard.props.steps[4].content).includes('SellerFixture'));assert(!text(liveWizard.props.steps[4].content).includes('Inventory'));
 console.log('PASS ListingForm offline callbacks: both channels compact loading/photo order, six slots, real failed Meeting validation cleared on switch, visible optional Destination, unverified input rejected, Google selection fills all fields, unit and clear')})().catch(e=>{console.error(e);process.exitCode=1})
