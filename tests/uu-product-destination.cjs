// Local provider mocks; no Google, Supabase or network requests.
const assert=require('node:assert/strict'), fs=require('node:fs'),ts=require('typescript')
const {randomUUID}=require('node:crypto');globalThis.crypto??={randomUUID}
let details={}, suggestions=[], calls=[],rpcCalls=[]
class ListingApiError extends Error{constructor(message,status=400){super(message);this.status=status}}
const mocks={
 '@/lib/listing-validation':{ListingApiError},
 '@/lib/server/places-service':{guardPlacesRate(){},async searchPlaces(mode,id){calls.push([mode,id]);if(mode==='autocomplete')return suggestions;if(!details[id])throw new ListingApiError('not found',422);return details[id]}},
 '@/lib/server/supabase-secret':{requireUuServerSecret:()=>({url:'https://example.invalid',key:'mock'})},
 '@supabase/supabase-js':{createClient:()=>({rpc:async (name,args)=>{rpcCalls.push([name,args]);return {data:'11111111-1111-4111-8111-111111111111',error:null}}})},
}
const cache=new Map();function load(file){if(cache.has(file))return cache.get(file).exports;const m={exports:{}};cache.set(file,m);const built=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020},reportDiagnostics:true});assert(!built.diagnostics.some(d=>d.category===ts.DiagnosticCategory.Error),file);new Function('require','module','exports',built.outputText)(n=>mocks[n]|| (n.startsWith('@/lib/')?load(n.slice(2)+'.ts'):require(n)),m,m.exports);return m.exports}
const {parseProductDestination,productDeliveryArea}=load('lib/product-destination.ts');const {verifyProductDestination,stageProductDestination}=load('lib/server/product-destination-service.ts');
const address={street:'10 Fixture Road',streetNumber:'10',streetName:'Fixture Road',city:'Fixture City',provinceCode:'ON',postalCode:'N6A 1A1',countryCode:'CA'}
const id='FixturePlace123', id2='FixturePlace456';details[id]={placeId:id,deliveryAddress:address};details[id2]={placeId:id2,deliveryAddress:address};const full={placeId:id,streetNumber:'10',streetName:'Fixture Road',city:'Fixture City',provinceCode:'ON',postalCode:'N6A1A1',unit:'203'};
;(async()=>{
 assert.equal(parseProductDestination(null),null);assert.equal(parseProductDestination({}),null);assert.throws(()=>parseProductDestination({city:'London'}));assert.throws(()=>parseProductDestination({...full,postalCode:'ZZZ'}));assert.throws(()=>parseProductDestination({...full,extra:'x'}));
 assert.equal((await verifyProductDestination(parseProductDestination({placeId:id}),'seller')).streetNumber,'10');assert.equal((await verifyProductDestination(parseProductDestination(full),'seller')).postalCode,'N6A 1A1');
 await assert.rejects(()=>verifyProductDestination(parseProductDestination({...full,city:'Wrong City'}),'seller'),/does not match/);
 const textual=parseProductDestination({...full,placeId:''});suggestions=[{placeId:id}];assert.equal((await verifyProductDestination(textual,'seller')).placeId,id);suggestions=[{placeId:id},{placeId:id2}];await assert.rejects(()=>verifyProductDestination(textual,'seller'),/uniquely/);suggestions=[];await assert.rejects(()=>verifyProductDestination(textual,'seller'),/uniquely/);
 const before=calls.length;assert.deepEqual(await stageProductDestination(null,'seller'),{preferred_destination_ref:null,preferred_delivery_area:null});assert.equal(calls.length,before);assert.equal(rpcCalls.length,0);
 const staged=await stageProductDestination(parseProductDestination(full),'seller');assert.equal(rpcCalls.length,1);assert.equal(rpcCalls[0][1].p_destination.unit,'203');assert.deepEqual(productDeliveryArea(staged.preferred_delivery_area),{countryCode:'CA',provinceCode:'ON',cityLabel:'Fixture City',postalPrefix:'N6A'});assert(!JSON.stringify(staged).includes('Fixture Road'));assert(!JSON.stringify(staged).includes(id));assert(!JSON.stringify(staged).includes('N6A 1A1'));assert.equal(productDeliveryArea({...staged.preferred_delivery_area,street:'private'}),null);
 console.log('PASS Destination optional, ID, exact textual match, ambiguity, mismatch, canonical address, private proof and coarse projection (mocked providers only)')
})().catch(e=>{console.error(e);process.exitCode=1})
