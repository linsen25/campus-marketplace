const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const read = path => fs.readFileSync(path,'utf8')
const m={exports:{}}
new Function('exports',ts.transpileModule(read('lib/delivery-destination.ts'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText)(m.exports)
const {parseDeliveryAddress,fullCanadianPostalCode}=m.exports
const c=(type,longText,shortText=longText)=>({types:[type],longText,shortText})
const components=[c('country','Canada','CA'),c('administrative_area_level_1','Ontario','ON'),c('locality','Fixture City'),c('street_number','123'),c('route','Fixture Road'),c('postal_code','N6A 1A1')]
assert.deepEqual(parseDeliveryAddress(components),{street:'123 Fixture Road',city:'Fixture City',provinceCode:'ON',postalCode:'N6A 1A1',countryCode:'CA'})
for(const type of ['country','administrative_area_level_1','locality','street_number','route','postal_code']) assert.equal(parseDeliveryAddress(components.filter(x=>!x.types.includes(type))),null,type)
assert.equal(parseDeliveryAddress(components.map(x=>x.types.includes('country')?c('country','United States','US'):x)),null)
assert.equal(fullCanadianPostalCode('n6a3k7'),'N6A 3K7')
for(const s of ['NNN','N6A','N6A 1D1','N6A3K7X','']) assert.equal(fullCanadianPostalCode(s),null)
const editor=read('components/home/offer-editor.tsx'), css=read('components/home/offer-ui.module.css'), api=read('lib/offers-api.ts'), places=read('lib/server/places-service.ts'), endpoint=read('pages/api/places/[action].ts')
assert(editor.includes("listing.live?.meetingLocationDetail ?? ''"))
assert(editor.includes('buyer && (!destination || destinationQuery !== destination.street'))
assert(editor.includes('purpose="delivery"'))
assert(editor.includes('postalPrefix: normalizedPrefix'))
assert(editor.includes('setPostalPrefix(address.postalCode)'))
assert(editor.includes('readOnly={buyer}'))
assert(!api.includes('postal_code:')&&!api.includes('street:'))
assert(places.includes("'id,formattedAddress,addressComponents'"))
assert(places.includes('parseDeliveryAddress(data.addressComponents)'))
assert(endpoint.includes("action === 'delivery-details'"))
assert(css.includes('background: #68686f'))
assert(css.includes('.locationDetailCount'))
console.log('PASS Canadian destination component parser, invalid/missing data, Offer privacy projection and UI static contracts (offline fixtures, not live provider/browser/checkout)')
// Exercise the actual Places service and HTTP handler with controlled transport only.
// Campus polygon and authentication are explicit test doubles; no live credentials or network.
class ApiError extends Error { constructor(message,status=400){super(message);this.status=status} }
let authenticated=true, origin=true, provider='complete', calls=0, lastOptions
function load(path, imports) {
 const module={exports:{}}
 new Function('require','module','exports',ts.transpileModule(read(path),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText)(name=>{
   if(Object.prototype.hasOwnProperty.call(imports,name)) return imports[name]
   throw Error('Unexpected mock dependency '+name)
 },module,module.exports)
 return module.exports
}
process.env.GOOGLE_PLACES_API_KEY='fixture-only-not-a-real-key'
const common={ '@/lib/listing-validation':{ListingApiError:ApiError},'@/lib/geo/western-campus':{isWithinWesternCampus:()=>false},'@/lib/delivery-destination':m.exports,'@/lib/marketplace-test-environment':{configuredUuProjectRef:()=>true}}
const service=load('lib/server/places-service.ts',common)
const handler=load('pages/api/places/[action].ts',{...common,'@/lib/server/places-service':service,'@/lib/supabase/server':{createMarketplaceClient:()=>({})},'@/lib/server/marketplace-auth':{requireSameOriginWrite(){if(!origin)throw new ApiError('Invalid origin.',403)},async requireMarketplaceUser(){if(!authenticated)throw new ApiError('Log in.',401);return{id:'fixture-user'}}}}).default
const oldFetch=global.fetch
global.fetch=async(url,options)=>{
 calls++;lastOptions=options
 if(provider==='failure') return {ok:false}
 return {ok:true,json:async()=>({id:provider==='mismatch'?'another_fixture':'fixture_place',displayName:{text:'Fixture'},formattedAddress:'Fixture address',addressComponents:provider==='incomplete'?components.slice(0,-1):components,raw:'fixture-only-not-a-real-key'})}
}
async function invoke(body={placeId:'fixture_place',sessionToken:'11111111-1111-4111-8111-111111111111'},method='POST'){
 const res={code:200,headers:{},setHeader(k,v){this.headers[k]=v;return this},status(n){this.code=n;return this},json(data){this.data=data;return this}}
 await handler({method,query:{action:'delivery-details'},body},res)
 assert.equal(res.headers['Cache-Control'],'private, no-store')
 assert(!JSON.stringify(res.data).includes('fixture-only-not-a-real-key'))
 return res
}
;(async()=>{
 assert.equal((await invoke(undefined,'GET')).code,405)
 authenticated=false;assert.equal((await invoke()).code,401);authenticated=true
 origin=false;assert.equal((await invoke()).code,403);origin=true
 assert.equal((await invoke({placeId:'fixture_place',sessionToken:'invalid'})).code,400)
 assert.equal(calls,0)
 let result=await invoke();assert.equal(result.code,200);assert.deepEqual(result.data.deliveryAddress,parseDeliveryAddress(components))
 assert.equal(lastOptions.headers['X-Goog-FieldMask'],'id,formattedAddress,addressComponents')
 assert.equal(lastOptions.cache,'no-store')
 assert(!Object.hasOwn(result.data,'addressComponents'))
 provider='incomplete';assert.equal((await invoke()).code,422)
 provider='mismatch';assert.equal((await invoke()).code,422)
 provider='failure';assert.equal((await invoke()).code,503)
 console.log('PASS actual delivery-details HTTP handler, auth/origin, field mask, provider response, mismatch, missing fields and sanitized upstream failure (mock transport)')
})().catch(error=>{console.error(error);process.exitCode=1}).finally(()=>{global.fetch=oldFetch})
