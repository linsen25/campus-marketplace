const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const read = p => fs.readFileSync(p, 'utf8')
const jsx = (type, props) => ({type, props: props || {}})
const walk = function*(node) {
  if(Array.isArray(node)) { for(const child of node) yield* walk(child); return }
  if(node && typeof node === 'object' && node.props) {yield node; yield* walk(node.props.children)}
}
const mock = () => null
const Loading = () => null
const line = () => null
const avatar = () => null
const ReadError = () => null
let owner='owner', sessionLoading=false, ownStatus='ready', reads=[], index=0
const shop={id:'shop',ownerId:'owner',name:'Example shop',category:'Other',tags:[],description:'Description'}
const styles=new Proxy({}, {get:(_,k)=>k==='__esModule'?false:String(k)})
const jsxRuntime={jsx,jsxs:jsx,Fragment:Symbol('fragment')}
function load(file,mocks){
  const t=ts.transpileModule(read(file),{reportDiagnostics:true,compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2020,esModuleInterop:true}})
  assert.deepEqual(t.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error),[])
  const m={exports:{}}
  new Function('require','module','exports',t.outputText)(name=>{
    if(name.endsWith('.module.css'))return styles
    if(name==='react/jsx-runtime')return jsxRuntime
    if(Object.hasOwn(mocks,name))return mocks[name]
    throw Error('Unexpected import: '+name)
  },m,m.exports)
  return m.exports
}
const {ProfileChannelSummary}=load('components/home/profile-channel-summary.tsx',{
  react:{useState:initial=>{const i=index++;return [i===0?initial:reads[i-1]??initial,()=>{}]},useEffect:()=>{}},
  'lucide-react':{Package:mock,Store:mock,ArrowUpRight:mock},
  '@/components/ui/data-loading-skeletons':{LoadingLine:line,ProfileSummaryLoading:Loading},
  '@/components/listings/marketplace-session':{useMarketplaceSession:()=>({seller:owner?{id:owner,displayName:'User'}:null,loading:sessionLoading})},
  '@/hooks/use-own-shop-profile':{useOwnShopProfile:()=>({status:ownStatus,shop:ownStatus==='ready'?shop:null,refresh:mock})},
  '@/lib/listings-api':{getMyListings:mock,marketplaceRequest:mock},
  '@/lib/resale-listing-preferences':{validateResalePreferences:mock},
  '@/lib/reviews-api':{getPublicReviewSummary:mock},
  './profile-avatar':{ProfileAvatar:avatar},
  '@/components/listings/content-state-error':{ContentReadError:ReadError},
})
const ready=(scope,data)=>({scope,status:'ready',data})
const pending=scope=>({scope,status:'loading'})
const failed=scope=>({scope,status:'error'})
const pref={preferredFulfillment:'DELIVERY',preferredPaymentMode:'in_person'}
const setup=()=>[ready('owner',[]),ready('owner:shop',[]),ready('owner',{orders:[]}),ready('owner',{reviewCount:0}),ready('owner:shop',{reviewCount:0}),ready('owner',pref)]
const tree=membershipStatus=>{index=0;return ProfileChannelSummary({username:'User',membership:null,membershipStatus,freeBetaAccess:false,onResaleSettings:mock,onShopSettings:mock})}
const section=(t,label)=>[...walk(t)].find(n=>n.props['aria-label']===label)
const skeleton=t=>[...walk(t)].some(n=>n.type===Loading)
const details=t=>[...walk(t)].some(n=>n.type==='dl')
const resale=t=>section(t,'My Resale summary')
const shopCard=t=>section(t,'My Shop summary')
reads=setup();reads[5]=pending('owner');let t=tree('ready')
assert(skeleton(resale(t))&&!details(resale(t)));assert(!skeleton(shopCard(t))&&details(shopCard(t)))
reads=setup();reads[1]=pending('owner:shop');t=tree('ready')
assert(!skeleton(resale(t))&&details(resale(t)));assert(skeleton(shopCard(t))&&!details(shopCard(t)))
reads=setup();t=tree('loading');assert(skeleton(shopCard(t))&&!details(shopCard(t)))
reads=setup();reads[2]=pending('owner');t=tree('ready');assert(skeleton(resale(t))&&skeleton(shopCard(t)))
reads=setup();reads[5]=failed('owner');t=tree('ready');assert(details(resale(t))&&!skeleton(resale(t)));assert([...walk(t)].some(n=>n.props.role==='alert'||n.type===ReadError))
reads=setup();reads[0]=pending('owner');reads[5]=failed('owner');t=tree('ready');assert(skeleton(resale(t))&&!details(resale(t)));assert(![...walk(t)].some(n=>n.props.role==='alert'||n.type===ReadError))
reads=setup();ownStatus='absent';t=tree('ready');assert(!skeleton(shopCard(t))&&!details(shopCard(t)))
reads=setup();ownStatus='error';t=tree('ready');assert(!skeleton(shopCard(t)))
owner='';ownStatus='loading';sessionLoading=false;t=tree('ready');assert(!skeleton(resale(t))&&!skeleton(shopCard(t)))
sessionLoading=true;t=tree('ready');assert(skeleton(resale(t))&&skeleton(shopCard(t)))
const page=read('components/shops/shop-page.tsx')
assert.match(page,/\{reviewData\.loading \? \([\s\S]*?aria-label=\{resale \? 'Loading seller identity' : 'Loading shop identity'\}[\s\S]*?\) : <ShopStorefrontHero/)
assert.match(page,/\{reviewData\.loading \? <ReviewListSkeleton/)
const identity=read('components/listings/listing-card-presentation.tsx')
assert.match(identity,/if \(!identity\) return \([\s\S]*?identityNameSkeleton[\s\S]*?const name = shop/)
assert.match(identity,/Promise\.allSettled\(/)
console.log('PASS: profile cards reveal independently only after their required reads settle; errors/absent/session transitions; Market identity and Hero loading boundaries (render logic/source, not browser)')
