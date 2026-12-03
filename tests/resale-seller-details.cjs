// Offline validation + owner API and shared Hero source/render contracts. No live credentials.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const read = p => fs.readFileSync(p,'utf8')
const jsx = (type,props) => ({type,props:props||{}})
function load(p,mocks={}) {
  const module={exports:{}}
  const result=ts.transpileModule(read(p),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2020,esModuleInterop:true},reportDiagnostics:true,fileName:p})
  assert.equal(result.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0,p)
  new Function('require','module','exports',result.outputText)(name=>{
    if(name==='react/jsx-runtime') return {jsx,jsxs:jsx,Fragment:'fragment'}
    if(Object.hasOwn(mocks,name)) return mocks[name]
    if(name.endsWith('.css')) return {__esModule:true,default:new Proxy({},{get:(_,key)=>String(key)})}
    throw new Error('Unmocked import: '+name+' in '+p)
  },module,module.exports)
  return module.exports
}
function walk(node,predicate){
 if(node==null||typeof node==='boolean')return []
 if(Array.isArray(node))return node.flatMap(x=>walk(x,predicate))
 if(typeof node!=='object')return predicate(node)?[node]:[]
 return [...(predicate(node)?[node]:[]),...walk(node.props?.children,predicate)]
}
async function main(){
 const v=load('lib/resale-seller-details.ts')
 assert.equal(v.validateResaleSellerText('about','  Books！  '),'Books！')
 assert.equal(v.validateResaleSellerText('story','line one\nline two'),'line one\nline two')
 assert.equal(v.validateResaleSellerText('about','😀'.repeat(240)).length,480)
 assert.throws(()=>v.validateResaleSellerText('about','a'.repeat(241)))
 assert.throws(()=>v.validateResaleSellerText('story','a'.repeat(2001)))
 assert.throws(()=>v.validateResaleSellerText('about','a\nb'))
 assert.throws(()=>v.validateResaleSellerText('story','a\0b'))
 assert.throws(()=>v.parseResaleSellerEdit({field:'emailVerified',value:true}))
 assert.throws(()=>v.parseResaleSellerEdit({field:'about',value:'hello',owner:'other'}))
 assert.throws(()=>v.parseResaleSellerDetails({about:'',story:'',emailVerified:'true',uwoVerified:false,memberSince:'2026-10-01'}))
 const parsed=v.parseResaleSellerDetails({about:'',story:'',emailVerified:false,uwoVerified:false,memberSince:'2026-10-01T00:00:00Z',email:'do-not-publish'})
 assert.deepEqual(Object.keys(parsed).sort(),['about','story','emailVerified','uwoVerified','memberSince'].sort())
 class ListingApiError extends Error{constructor(message,status=400){super(message);this.status=status}}
 const owner='12345678-1234-4234-8234-123456789abc', other='12345678-1234-4234-8234-123456789abd'
 let persisted=null,fail=false,signIn=true,confirmed=true,writes=0
 const client={from(table){assert.equal(table,'resale_seller_profiles');return{
  select(columns){assert.equal(columns,'about,story');return {eq(k,id){assert.equal(k,'user_id');assert.equal(id,owner);return {maybeSingle:async()=>({data:persisted,error:fail?{}:null})}}}},
  upsert(input,opts){assert.equal(input.user_id,owner);assert.equal(Object.keys(input).length,2);assert.deepEqual(opts,{onConflict:'user_id',defaultToNull:false});writes++;const {user_id,...fields}=input;if(!fail)persisted={...(persisted||{about:'',story:''}),...fields};return{select(columns){assert.equal(columns,'about,story');return {single:async()=>({data:persisted,error:fail?{}:null})}}}}
 }}}
 const handler=load('pages/api/profile/resale-seller-details.ts',{
   '@/lib/supabase/server':{createMarketplaceClient:()=>client},
   '@/lib/server/marketplace-auth':{requireMarketplaceUser:async()=>{if(!signIn)throw new ListingApiError('login',401);if(!confirmed)throw new ListingApiError('verify',403);return{id:owner}},requireSameOriginWrite:req=>{if(req.headers['x-marketplace-request']!=='1')throw new ListingApiError('origin',403)}},
   '@/lib/listing-validation':{ListingApiError},'@/lib/resale-seller-details':v
 }).default
 const call=async(method,body,who=owner,header='1')=>{let res={setHeader(){},status(n){this.code=n;return this},json(v){this.body=v;return this}};await handler({method,query:{owner:who},headers:{'x-marketplace-request':header},body},res);return res}
 assert.deepEqual((await call('GET')).body,{about:'',story:''})
 assert.equal((await call('PUT',{field:'about',value:'Books'},other)).code,403)
 assert.equal((await call('PUT',{field:'about',value:'Books'},owner,'0')).code,403)
 assert.equal((await call('PUT',{field:'emailVerified',value:true})).code,400)
 assert.equal(writes,0)
 signIn=false;assert.equal((await call('GET')).code,401);signIn=true
 confirmed=false;assert.equal((await call('PUT',{field:'about',value:'Books'})).code,403);confirmed=true
 assert.deepEqual((await call('PUT',{field:'about',value:'Books'})).body,{about:'Books',story:''})
 assert.deepEqual((await call('PUT',{field:'story',value:'Story'})).body,{about:'Books',story:'Story'})
 assert.deepEqual((await call('PUT',{field:'about',value:''})).body,{about:'',story:'Story'})
 fail=true;assert.equal((await call('GET')).code,503);assert.equal((await call('PUT',{field:'story',value:'No fake success'})).code,503);fail=false
 assert.equal((await call('GET')).body.story,'Story')
 const stub=()=>null
 let hooks=[],cursor=0
 const react={useState(initial){const i=cursor++;if(!(i in hooks))hooks[i]=initial;return[hooks[i],v=>{hooks[i]=typeof v==='function'?v(hooks[i]):v}]},useEffect(){}}
 const hero=load('components/shops/shop-storefront-preview.tsx',{
 'lucide-react':new Proxy({},{get:()=>stub}),'react':react,'motion/react':{AnimatePresence:stub,motion:{},useReducedMotion:()=>false},'@/components/animata/button/shining-button':{__esModule:true,default:stub},'@/components/react-bits/pulse-heart':{__esModule:true,default:stub},'./shop-pro-badge':{ShopProBadge:stub},'./public-identity-badge':{PublicIdentityBadge:'PublicIdentityBadge',PublicOwnerVerificationBadge:'PublicOwnerVerificationBadge'}
 }).ShopStorefrontHero
 const base={name:'SellerFixture',category:'Personal Seller',description:'Books',about:'Story',imageUrl:'',emailVerified:true,uwoVerified:false,membershipTier:null}
 const show=(overrides={})=>{cursor=0;return hero({shop:base,imageUrl:'',subjectKind:'resale',publicDetail:true,showFavorite:false,memberSince:'2026-10-01T00:00:00Z',...overrides})}
 let tree=show();assert.equal(tree.props['data-public-storefront-hero'],true)
 assert.equal(walk(tree,n=>n.type==='img')[0].props.src,'/static/images/default-avatar.png')
 const publicBadge=walk(tree,n=>n.type==='PublicIdentityBadge')[0];assert.equal(publicBadge.props.emailVerified,true);assert.equal(publicBadge.props.uwoVerified,false)
 assert(walk(tree,n=>n==='October 2026').length===0)
 hooks=[];tree=show({imageUrl:'/api/profile/avatar/fixture?v=1',fallbackImage:'/api/profile/avatar/fixture?v=1'})
 assert.equal(walk(tree,n=>n.type==='img')[0].props.src,'/api/profile/avatar/fixture?v=1')
 walk(tree,n=>n.type==='img')[0].props.onError();tree=show({imageUrl:'/api/profile/avatar/fixture?v=1',fallbackImage:'/api/profile/avatar/fixture?v=1'})
 assert.equal(walk(tree,n=>n.type==='img')[0].props.src,'/static/images/default-avatar.png')
 hooks=[];tree=show({subjectKind:'shop',publicDetail:false,shop:{...base,emailVerified:false,uwoVerified:false,membershipTier:'pro'},imageUrl:'/api/shop/logo-image/fixture'})
 assert.equal(tree.props['data-public-storefront-hero'],undefined)
 assert.equal(walk(tree,n=>n.type==='img')[0].props.src,'/api/shop/logo-image/fixture')
 const css=read('components/shops/shop-storefront-preview.module.css')
 assert.match(css,/\.hero\[data-public-storefront-hero='true'\] \.avatar \{[^}]*border-radius: 50%/)
 const page=read('components/shops/shop-page.tsx'),detailCss=read('components/shops/shop-market-detail.module.css')
 assert(page.includes("uwoVerified: shop.uwoVerified === true"));assert(page.includes('shop.sellerDetailsUnavailable'))
 assert(page.includes('verificationOwnerId={resale ? undefined : shop.sellerProfileId}'))
 assert(detailCss.includes(".marketHero[data-subject='resale'] { grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr)"))
 assert(detailCss.includes('.reviewControls .foldAction, .storyHeading .foldAction { flex: 0 0 124px'))
 assert(read('components/home/resale-public-identity.tsx').includes('invalidatePublicShopRead(`resale:${owner}`)'))
 console.log('PASS seller text and owner API contract, partial save, auth/owner/field rejection, error handling, public-only avatar/badge/fallback render and cache wiring (mocked; no browser/network/DB)')
}
main().catch(e=>{console.error(e);process.exitCode=1})
