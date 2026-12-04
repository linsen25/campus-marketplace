const TARGETS = ["lib/public-shop-api.ts", "components/listings/listing-card-presentation.tsx", "components/listings/market-layout.tsx", "components/shops/shop-products.tsx", "components/home/profile-channel-summary.tsx", "components/reviews/use-shop-reviews.ts", "components/listings/marketplace-session.tsx", "hooks/use-public-shop-read.ts", "components/shops/shop-page.tsx"]
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const root = process.cwd()
const read = p => fs.readFileSync(path.join(root,p),'utf8')
const compile = (text, name) => {
  const r = ts.transpileModule(text,{fileName:name,compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX},reportDiagnostics:true})
  assert.equal(r.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0,name)
  return r.outputText
}
function harness() {
  let slots=[],i=0,pending=[],rendering=false
  const equal=(a,b)=>a&&b&&a.length===b.length&&a.every((x,j)=>Object.is(x,b[j]))
  const react={
    useState(initial){const k=i++;if(!slots[k])slots[k]={value:typeof initial==='function'?initial():initial};return [slots[k].value,v=>{slots[k].value=typeof v==='function'?v(slots[k].value):v}]},
    useRef(initial){const k=i++;if(!slots[k])slots[k]={current:initial};return slots[k]},
    useCallback(fn,deps){const k=i++;if(!slots[k]||!equal(slots[k].deps,deps))slots[k]={deps,value:fn};return slots[k].value},
    useEffect(fn,deps){const k=i++;const old=slots[k];if(!old||!equal(old.deps,deps)){slots[k]={deps,cleanup:old?.cleanup};pending.push(()=>{old?.cleanup?.();slots[k].cleanup=fn()})}},
    useContext(c){return c.value},
    createContext(value){return {value,Provider:'ContextProvider'}}
  }
  react.useLayoutEffect=react.useEffect
  const listeners=new Map(),timers=new Map()
  let seq=0
  const target={
    addEventListener(name,cb){if(!listeners.has(name))listeners.set(name,new Set());listeners.get(name).add(cb)},
    removeEventListener(name,cb){listeners.get(name)?.delete(cb)},
    dispatchEvent(e){for(const cb of [...(listeners.get(e.type)||[])])cb(e)}
  }
  const element={style:{visibility:''},inert:false}
  const redirects=[]
  const win={...target,location:{replace:v=>redirects.push(v)},sessionStorage:{setItem(){},removeItem(){}}}
  const doc={...target,visibilityState:'visible',getElementById:()=>element}
  const globals={window:win,document:doc,AbortController,CustomEvent:class {constructor(type,opts){this.type=type;this.detail=opts?.detail}},setTimeout(fn,delay){const id=++seq;timers.set(id,{fn,delay});return id},clearTimeout(id){timers.delete(id)},console,URLSearchParams,encodeURIComponent,Date}
  const jsx=(type,props,key)=>({type,props:props||{},key})
  function load(file,mocks={},extra={}) {
    const module={exports:{}}
    const req=name=>{
      if(name==='react')return react
      if(name==='react/jsx-runtime')return {jsx,jsxs:jsx,Fragment:'Fragment'}
      if(Object.prototype.hasOwnProperty.call(mocks,name))return mocks[name]
      if(name.endsWith('.css'))return {default:{}}
      throw new Error('Unmocked dependency '+name+' for '+file)
    }
    const ctx={module,exports:module.exports,require:req,...globals,...extra}
    vm.runInNewContext(compile(read(file),file),ctx,{filename:file})
    return module.exports
  }
  return {react,win,doc,element,redirects,timers,load,render(fn){i=0;pending=[];const result=fn();const effects=pending.slice();for(const run of effects)run();return result},unmount(){for(const s of slots)s?.cleanup?.();slots=[]},event(type,props={}){win.dispatchEvent({type,...props})},runTimer(){const t=[...timers.entries()][0];assert(t,'timer required');timers.delete(t[0]);t[1].fn()}}
}
const drain=async()=>{for(let i=0;i<12;i++)await Promise.resolve()}
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}}
const stateOf=x=>x.props.value
async function sessionTest(){
 const h=harness();let asPath='/listings',actor='A';let pending=[]
 const mod=h.load('components/listings/marketplace-session.tsx',{
   'next/router':{useRouter:()=>({asPath})},
   '@/lib/listings-api':{marketplaceRequest:()=>{let d=deferred();pending.push(d);return d.promise}},
   '@/lib/marketplace-auth':{marketplaceAuthEntry:p=>'/login?next='+p}
 })
 const render=()=>stateOf(h.render(()=>mod.MarketplaceSessionProvider({children:null,expectedActorId:actor})))
 let s=render();assert.equal(s.loading,true);pending.shift().resolve({seller:{id:'A',displayName:'A'}});await drain()
 s=render();assert.equal(s.seller.id,'A');const refresh=s.refresh
 asPath='/listings?shop=abc';s=render();assert.equal(s.seller.id,'A');assert.equal(s.loading,false);assert.equal(s.refresh,refresh)
 pending.shift().resolve({seller:{id:'A',displayName:'A'}});await drain()
 assert.equal(render().seller.id,'A')
 actor='B';s=render();assert.equal(s.seller,null);assert.equal(s.loading,true)
 pending.shift().resolve({seller:{id:'B',displayName:'B'}});await drain();assert.equal(render().seller.id,'B')
 const request=render().refresh();const d=pending.shift();d.resolve({seller:{id:'A'}});await assert.rejects(request);assert.equal(h.redirects.length,1);assert.equal(h.element.inert,true)
 h.unmount()
 console.log('PASS actual session hook: same actor navigation preserves identity and callback; actor switch and mismatch fail closed')
}
async function shopCacheTest(){
 const h=harness();let actor='A',key='seller:1',q=[]
 const api=h.load('hooks/use-public-shop-read.ts',{'@/components/listings/marketplace-session':{useMarketplaceSession:()=>({seller:actor?{id:actor}:null})}})
 const load=()=>{const d=deferred();q.push(d);return d.promise}
 const render=(initial)=>h.render(()=>api.usePublicShopRead(key,load,initial))
 assert.equal(render().loading,true)
 q.shift().resolve({shops:[{id:'one'}],refreshAfterMs:30000});await drain()
 const a=render();assert.equal(a.loading,false);assert.equal(a.data.shops[0].id,'one')
 h.event('focus');const pending=q.shift();const during=render();assert.equal(during.loading,false);assert.equal(during.data,a.data)
 pending.resolve({shops:[{id:'one'}],refreshAfterMs:30000});await drain()
 assert.equal(render().data,a.data)
 h.unmount()
 const seeded=render();assert.equal(seeded.loading,false);assert.equal(seeded.data.shops[0].id,'one');assert.equal(q.length,0)
 h.event('focus');q.shift().reject(Error('denied'));await drain();assert.equal(render().data,undefined);assert.ok(render().error)
 render().retry();render();assert.equal(render().data,undefined);q.shift().resolve({shops:[{id:'one'}],refreshAfterMs:30000});await drain()
 actor='B';const changed=render();assert.equal(changed.data,undefined);assert.equal(changed.loading,true)
 q.shift().resolve({shops:[{id:'two'}]});await drain();assert.equal(render().data.shops[0].id,'two')
 h.event('marketplace-session-signout-confirmed');assert.equal(render().data,undefined);h.event('focus');assert.equal(q.length,0)
 h.unmount()
 console.log('PASS actual Shop cache: warm remount, silent focus, failure clears, retry, account isolation and logout')
}
async function productTest(){
 const h=harness();let actor='A',q=[]
 const comp=h.load('components/shops/shop-products.tsx',{
   'next/router':{useRouter:()=>({push:()=>Promise.resolve(true)})},
   '@/components/listings/marketplace-session':{useMarketplaceSession:()=>({seller:{id:actor}})},
   '@/lib/record-marketplace-view':{recordShopView(){}},
   '@/components/listings/content-state-error':{ContentReadError:'Error'},
   '@/components/listings/demo-listing-card':{DemoListingCard:'Demo'},
   '@/components/listings/market-pagination':{MarketPagination:'Pagination'},
   '@/components/listings/published-listing-card':{PublishedListingCard:'Card'},
   '@/components/ui/workspace-skeletons':{ListingSkeletonGrid:'Skeleton'},
   '@/lib/public-shop-api':{readPublicShopProducts:()=>{const d=deferred();q.push(d);return d.promise}},
   './shop-demo-data':{demoShopProducts:[]},
   './use-shop-section-scroll':{useShopSectionScroll:()=>()=>{}}
 })
 const render=()=>h.render(()=>comp.ShopProducts({allowDemo:false,favorites:{},onFavorite(){}}))
 const status=x=>x.props['data-shop-products']
 const row={id:'one',listingChannel:'shop',status:'available',seller:{id:'S'}}
 const response={listings:[row],hasNextPage:false,refreshAfterMs:30000}
 assert.equal(status(render()),'loading');q.shift().resolve(response);await drain();assert.equal(status(render()),'ready')
 h.event('focus');assert.equal(status(render()),'ready');assert.equal(status(render()),'ready')
 q.shift().resolve(response);await drain();assert.equal(status(render()),'ready')
 h.runTimer();assert.equal(status(render()),'ready');assert.equal(status(render()),'ready')
 q.shift().resolve(response);await drain()
 actor='B';assert.equal(status(render()),'loading');q.shift().reject(Error('denied'));await drain();assert.equal(status(render()),'error')
 h.unmount();console.log('PASS actual ShopProducts: focus/timer keep cards; account change hides old result; failed read shows error')
}
async function apiTest(){
 const h=harness();let request
 const mod=h.load('lib/public-shop-api.ts',{}, {fetch:async(url,opts)=>{request={url,opts};return {ok:true,json:async()=>({listings:[]})}}})
 await mod.readPublicShopProducts({page:1});assert.equal(request.opts.credentials,'same-origin');assert.equal(request.opts.cache,'no-store')
 const identity=read('components/listings/listing-card-presentation.tsx');assert.match(identity,/seller-avatar.*credentials: 'same-origin'/)
 console.log('PASS authenticated Shop request includes same-origin cookies; seller avatar transport static contract')
}
(async()=>{
 for(const file of TARGETS)compile(read(file),file)
 await sessionTest();await shopCacheTest();await productTest();await apiTest()
 const market=read('components/listings/market-layout.tsx'),profile=read('components/home/profile-channel-summary.tsx'),reviews=read('components/reviews/use-shop-reviews.ts'),shop=read('components/shops/shop-page.tsx')
 assert.match(market,/setShopSearchStatus\(previous => previous === 'ready' \? previous : 'loading'\)/)
 assert.match(market,/setListingPending\(!hasListingResult\.current\)/)
 assert.match(profile,/previous\.scope === scope && previous\.status === 'ready' \? previous/)
 assert.match(reviews,/previous\.id === scope && !previous\.loading && !previous\.error \? previous/)
 assert.match(shop,/page === 1 \? initialResult : undefined/)
 console.log('PASS actual candidate TS/TSX transpilation and Market/Profile/Review/page-scope static contracts')
})().catch(e=>{console.error(e);process.exitCode=1})
