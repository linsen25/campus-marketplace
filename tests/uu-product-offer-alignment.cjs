const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const cache = new Map()
function load(file) {
  if (cache.has(file)) return cache.get(file).exports
  const mod = {exports:{}}; cache.set(file,mod)
  const built = ts.transpileModule(fs.readFileSync(file,'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020},reportDiagnostics:true})
  assert.equal(built.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0,file)
  new Function('require','module','exports',built.outputText)(n=>n.startsWith('@/')?load(n.slice(2)+'.ts'):require(n),mod,mod.exports)
  return mod.exports
}
const {validateListingInput} = load('lib/listing-validation.ts')
const {mapListing} = load('lib/supabase/listing-mapper.ts')
const {previewProductImportCsv,productImportTemplate}=load('lib/product-import-csv.ts')
const base={title:'Test',description:'',price:1250,currency:'CAD',category:'Textbooks & School',condition:'good',photoUrls:[],expectedImageCount:1,preferredFulfillment:'DELIVERY',preferredPaymentMode:'uu_pay',estimatedDeliveryFeeCents:250,preferredDeliveryMethod:'courier'}
for(const method of ['courier','seller_delivery']) assert.equal(validateListingInput({...base,preferredDeliveryMethod:method}).preferredDeliveryMethod,method)
for(const method of [null,'','fake']) assert.throws(()=>validateListingInput({...base,preferredDeliveryMethod:method}))
for(const payment of ['in_person','interac_etransfer','external']) assert.throws(()=>validateListingInput({...base,preferredPaymentMode:payment}),/UU Pay/)
const old={...base,preferredPaymentMode:'interac_etransfer',preferredDeliveryMethod:null}
assert.equal(validateListingInput(old,old).preferredDeliveryMethod,null)
assert.throws(()=>validateListingInput({...old,estimatedDeliveryFeeCents:500},old))
assert.equal(mapListing({listing_images:[],profiles:{id:'x',display_name:'test'},preferred_delivery_method:'seller_delivery'},()=> '').preferredDeliveryMethod,'seller_delivery')
for(const channel of ['shop','resale']){
 const template=productImportTemplate(channel)
 assert.equal(previewProductImportCsv(template,channel).validCount,1)
 assert.equal(previewProductImportCsv(template.replace('"uu_pay"','"interac_etransfer"'),channel).invalidCount,1)
 assert.equal(previewProductImportCsv(template.replace('"courier"','""'),channel).invalidCount,1)
 assert.equal(previewProductImportCsv(template.replace('"courier"','"seller_delivery"'),channel).rows[0].deliveryMethod,'seller_delivery')
}
const sql=fs.readFileSync('.uu-staged-migrations/product_offer_alignment.review.sql','utf8')
assert(sql.includes('guard_resale_edit_integrity'))
assert(sql.includes('placeId'))
assert(!/update public\.listings set/i.test(sql))
const {offerListingBaseline,offerChangedFields}=load('lib/offer-changes.ts')
const defaults=offerListingBaseline({...base,preferredDeliveryMethod:'seller_delivery'},1250)
const offer={...defaults,currency:'CAD',note:'',dispatchDate:'2026-12-10',estimatedArrivalDate:'2026-12-11'}
assert.deepEqual(offerChangedFields(offer,defaults),['Dispatch date','Estimated arrival date'])
assert(offerChangedFields({...offer,deliveryMethod:'courier'},defaults).includes('Delivery method'))
assert(sql.includes('l.preferred_delivery_method') && sql.includes('basis.offer_terms, prior.offer_terms'))
const editor=fs.readFileSync('components/home/offer-editor.tsx','utf8')
assert(editor.includes("original?.fulfillment === 'delivery' ? original.deliveryMethod : listing.live?.preferredDeliveryMethod"))
const print=fs.readFileSync('lib/order-agreement-print.ts','utf8')
assert(print.includes('displayDeliveryDate(terms.dispatchDate)') && print.includes('displayDeliveryDate(terms.estimatedArrivalDate)'))
console.log('PASS product default validation, legacy compatibility, Shop/Resale CSV, mapper, snapshot display anchors (offline only).')
