const assert=require('node:assert/strict'); const fs=require('node:fs'); const ts=require('typescript');
const compile=(p,imports={})=>{const m={exports:{}};const code=ts.transpileModule(fs.readFileSync(p,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;new Function('require','module','exports',code)(k=>{if(k in imports)return imports[k];return {}},m,m.exports);return m.exports};
const dates=compile('lib/offer-delivery-dates.ts'); const {torontoCalendarDay,validDeliveryDate,deliveryDateError,calendarPickerDate,calendarPickerValue}=dates;
assert.equal(torontoCalendarDay(new Date('2026-12-02T02:00:00Z')),'2026-12-01');
assert.equal(torontoCalendarDay(new Date('2026-07-02T03:59:59Z')),'2026-07-01');
assert.equal(torontoCalendarDay(new Date('2026-07-02T04:00:00Z')),'2026-07-02');
for(const invalid of ['2026-02-29','2026-11-31','2026-13-01','2026-1-01','0000-01-01','',null]) assert.equal(validDeliveryDate(invalid),false);
assert(validDeliveryDate('2028-02-29'));
const now=new Date('2026-12-02T02:00:00Z');
assert.equal(deliveryDateError('2026-12-01','2026-12-01',now),'');
assert(deliveryDateError('2026-11-30','2026-12-01',now));assert(deliveryDateError('2026-12-03','2026-12-02',now));
assert.equal(calendarPickerValue(calendarPickerDate('2026-12-01')),'2026-12-01');
const api=compile('lib/offers-api.ts');
const offer={itemAmountCents:1500,note:'',currency:'CAD',paymentMode:'uu_pay',paymentMethod:'uu_pay',fulfillment:'delivery',deliveryFeeCents:200,deliveryMethod:'courier',dispatchDate:'2026-12-10',estimatedArrivalDate:'2026-12-11',deliveryArea:{countryCode:'CA',provinceCode:'ON',cityLabel:'Fixture City',postalPrefix:'N6A'}};
const payload=api.offerPayload(offer);assert.equal(payload.dispatch_date,offer.dispatchDate);assert.equal(payload.estimated_arrival_date,offer.estimatedArrivalDate);assert(!('street' in payload));assert(!('postal_code' in payload.delivery_area));
const legacy={...offer};delete legacy.dispatchDate;delete legacy.estimatedArrivalDate;assert(!('dispatch_date' in api.offerPayload(legacy)));
class ListingApiError extends Error{};
const mapper=compile('lib/server/offers-service.ts',{'@/lib/listing-validation':{ListingApiError},'@/lib/offer-delivery-dates':dates});
const mapped=mapper.mapTerms({item_amount_cents:1500,offer_terms:payload});assert.equal(mapped.dispatchDate,offer.dispatchDate);assert.equal(mapped.estimatedArrivalDate,offer.estimatedArrivalDate);
assert(!('dispatchDate' in mapper.mapTerms({item_amount_cents:1500,offer_terms:api.offerPayload(legacy)})));
assert.throws(()=>mapper.mapTerms({item_amount_cents:1500,offer_terms:{...payload,estimated_arrival_date:'2026-12-09'}}));
const changed=compile('lib/offer-changes.ts',{'@/lib/meeting-location':{normalizeMeetingLabel:v=>String(v??'').trim().toLowerCase()}}).offerChangedFields;
assert.deepEqual(changed({...offer,dispatchDate:'2026-12-09'},offer),['Dispatch date']);assert.deepEqual(changed({...offer,estimatedArrivalDate:'2026-12-12'},offer),['Estimated arrival date']);
const sql=fs.readFileSync('.uu-staged-migrations/offer_delivery_contract.review.sql','utf8');
for(const required of ['offer_delivery_address_proofs','offer_delivery_addresses','offer_delivery_address_ready','checkout_address_proofs','marketplace_stage_checkout_address','marketplace_private.offer_mutual_confirmed','delivery_dispatch_passed','grant execute on function public.marketplace_stage_offer_delivery_address(uuid,uuid,uuid,jsonb,text,jsonb) to service_role'])assert(sql.includes(required));
console.log('PASS delivery date/calendar, payload, mapTerms, historical compatibility, Changed and SQL review anchors (offline contracts only).');

const contact=compile('lib/delivery-destination.ts').deliveryContactError;
assert.equal(contact('Fixture Recipient','',''),'');
assert.equal(contact('Fixture Recipient','+1 (519) 555-0100','Leave with concierge'),'');
for (const args of [['  ','',''],['X'.repeat(121),'',''],['Fixture','bad phone',''],['Fixture','123',''],['Fixture','','X'.repeat(1001)],['Fixture\nName','','']]) assert(contact(...args));
for(const key of ['recipientName','phone','instructions','recipient_name','unit']) assert(!(key in api.offerPayload(offer)));
for(const required of ['marketplace_stage_offer_meeting_place','zz_offer_meeting_place_bound','require_delivery_recipient','grant execute on function public.marketplace_stage_offer_meeting_place(uuid,uuid,uuid,jsonb) to service_role']) assert(sql.includes(required));
console.log('PASS private recipient/contact validation, shared payload privacy and Meeting proof SQL anchors (offline only).');

;(async()=>{
 const contactModule=compile('lib/delivery-destination.ts');
 const fixture={placeId:'FixturePlace123',displayName:'Fixture Library',formattedAddress:'10 Fixture Rd, Fixture City, ON, Canada',location:{latitude:43,longitude:-81},deliveryAddress:{street:'10 Fixture Rd',city:'Fixture City',provinceCode:'ON',postalCode:'N6A 1A1',countryCode:'CA'}};
 let calls=0;
 const server=compile('lib/server/offer-delivery-address.ts',{
  '@/lib/listing-validation':{ListingApiError},'@/lib/delivery-destination':contactModule,
  '@/lib/meeting-location':{normalizeMeetingLabel:v=>String(v??'').trim().toLowerCase()},
  '@/lib/server/places-service':{guardPlacesRate(){},async searchPlaces(action,id,token,transport,coords,address){calls++;assert.equal(action,'details');assert.equal(id,fixture.placeId);assert(coords||address);return fixture}}
 });
 const selected={placeId:fixture.placeId,unit:'203',recipientName:'Fixture Recipient',phone:'+1 519 555 0100',instructions:'Concierge'};
 const canonical=server.privateAddress(await server.verifyDeliverySelection(selected,'fixture-actor'));
 assert.equal(canonical.recipient_name,selected.recipientName);assert.equal(canonical.phone,selected.phone);assert.equal(canonical.instructions,selected.instructions);assert.equal(canonical.street,fixture.deliveryAddress.street);
 await assert.rejects(server.verifyDeliverySelection({...selected,recipientName:''},'fixture-actor'));
 await assert.rejects(server.verifyDeliverySelection({...selected,street:'Injected address'},'fixture-actor'));
 const terms={meetup_place_id:fixture.placeId,meetup_location_provider:'google',meetup_location:fixture.displayName};
 await server.verifyMeetingSelection(terms,'fixture-actor');
 await assert.rejects(server.verifyMeetingSelection({...terms,meetup_location:'Different location'},'fixture-actor'));
 await assert.rejects(server.verifyMeetingSelection({...terms,meetup_place_id:null},'fixture-actor'));
 assert.equal(calls,3);
 console.log('PASS server verification helpers: mock Google provider, canonical private address, invalid contact/injected address/meeting label rejection.');
})().catch(e=>{console.error(e);process.exitCode=1});
