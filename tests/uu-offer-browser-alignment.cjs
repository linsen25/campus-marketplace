// Offline execution of the real OfferEditor with mocked rendering primitives.
// No DOM, Google, Stripe, or remote requests; not a browser test.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
let current
let requests = []
const react = {
  useState(initial) { const c=current, i=c.index++; if (!(i in c.slots)) c.slots[i]=typeof initial==='function'?initial():initial; return [c.slots[i],v=>{c.slots[i]=typeof v==='function'?v(c.slots[i]):v}] },
  useRef(initial) {const c=current,i=c.index++; if (!(i in c.slots)) c.slots[i]={current:initial};return c.slots[i]},
  useEffect(fn,deps) {const c=current,i=c.index++; const old=c.slots[i]; if(!old||deps.some((v,j)=>v!==old.deps[j])) {c.effects.push(()=>{old?.cleanup?.();c.slots[i]={deps,cleanup:fn()}})}},
}
const jsx=(type,props)=>({type,props:props||{}})
const mocks={
 'react':react,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},
 'lucide-react':{X:'X',Trash2:'Trash2',MapPin:'MapPin'},
 '@/components/@ui/input/input':{Input:'Input'},
 '@/components/animata/button/shining-button':'ShiningButton',
 '@/components/multi-step-form':'MultiStepForm',
 '@/components/listings/listing-media':{ListingMedia:'ListingMedia'},
 '@/components/listings/meeting-location-input':{MeetingLocationInput:'MeetingLocationInput'},
 '@/components/filter-interaction':'FilterInteraction',
 '@/components/ui/dialog-close-button':{DialogCloseButton:'DialogCloseButton'},
 '@/components/ui/fading-dialog':{FadingDialog:'FadingDialog'},
 '@/components/ui/segmented-control':{SegmentedControl:'SegmentedControl'},
 './offer-ui':{OfferEconomicsSummary:'OfferEconomicsSummary',OfferTermsSummary:'OfferTermsSummary'},
 './order-schedule-field':{OrderScheduleField:'OrderScheduleField'},
 '@/lib/listings-api':{marketplaceRequest:async (...args)=>{requests.push(args);return null}},
}
const cache=new Map()
function load(file){if(cache.has(file))return cache.get(file).exports;const mod={exports:{}};cache.set(file,mod);const built=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true},reportDiagnostics:true});assert.equal(built.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0,file);new Function('require','module','exports',built.outputText)(n=>{if(n.endsWith('.css'))return {};if(Object.hasOwn(mocks,n))return mocks[n];if(n.startsWith('@/lib/'))return load(n.slice(2)+'.ts');throw new Error('Unmocked dependency '+n)},mod,mod.exports);return mod.exports}
function find(tree,predicate){if(Array.isArray(tree)){for(const x of tree){const found=find(x,predicate);if(found)return found}}else if(tree&&typeof tree==='object'&&tree.props){if(predicate(tree))return tree;return find(tree.props.children,predicate)}}
function text(tree){if(Array.isArray(tree))return tree.map(text).join('');if(typeof tree==='string')return tree;if(tree?.props)return text(tree.props.children);return ''}
const {OfferEditor}=load('components/home/offer-editor.tsx')
const {parseDeliveryAddress}=load('lib/delivery-destination.ts')
const {calendarPickerDate,torontoCalendarDay}=load('lib/offer-delivery-dates.ts')
const {offerPayload}=load('lib/offers-api.ts')
const part=(type,longText,shortText=longText)=>({types:[type],longText,shortText})
const address=parseDeliveryAddress([part('street_number','10'),part('route','Fixture Road'),part('locality','Fixture City'),part('administrative_area_level_1','Ontario','ON'),part('country','Canada','CA'),part('postal_code','N6A 1A1')]);assert(address);assert.equal(address.street,'10 Fixture Road');assert.equal(address.postalCode,'N6A 1A1')
const date=(delta)=>{const d=calendarPickerDate(torontoCalendarDay());d.setDate(d.getDate()+delta);return d}
function editor(channel,buyer,initial,defaults={}){const state={index:0,slots:[],effects:[]};const sent=[];let wizard,step,root,closed=0;const listing={id:'fixture-listing',title:'Fixture',price:1495,photoUrls:[],live:{price:1495,listingChannel:channel,preferredFulfillment:'DELIVERY',preferredPaymentMode:'interac_etransfer',estimatedDeliveryFeeCents:250,preferredDeliveryMethod:buyer?'courier':null,...defaults}};const props={listing,buyer,initial,viewerId:buyer?'buyer':'seller',onClose(){closed++},async onSend(...args){sent.push(args)}};function render(){state.index=0;state.effects=[];current=state;root=OfferEditor(props);current=null;state.effects.forEach(fn=>fn());wizard=find(root,n=>n.type==='MultiStepForm');assert(wizard);step=wizard.props.steps[0].content;return wizard}render();return {sent,render,root:()=>root,closed:()=>closed,step:()=>step,wizard:()=>wizard,field(label){const n=find(step,n=>n.type==='label'&&text(n).trim()===label);assert(n,'missing '+label);const input=find(n,n=>n.type==='Input');assert(input);return input.props},set(label,value){this.field(label).onChange({target:{value}});render()},control(type,label){const n=find(step,n=>n.type===type&&(!label||n.props.label===label||n.props.dateLabel===label));assert(n,'missing '+type+' '+label);return n.props},dates(){for(const [label,delta] of [['Dispatch date',2],['Estimated arrival date',4]]){this.control('OrderScheduleField',label).onChange({mode:'scheduled',date:date(delta),time:''});render()}},async next(){const ok=await wizard.props.onContinue(0);render();return ok},async send(){assert(await wizard.props.onContinue(1));render();assert(!wizard.props.publishAction.props.disabled);wizard.props.publishAction.props.onClick();await Promise.resolve();await Promise.resolve();render();assert.equal(sent.length,1);return sent[0]}}}
;(async()=>{
 for(const channel of ['shop','resale']){
  const draft=editor(channel,true);const closeButton=()=>find(draft.root(),n=>n.type==='DialogCloseButton');const menu=()=>find(draft.root(),n=>n.props['aria-label']==='Discard Offer draft?');
  assert(!menu());closeButton().props.onClick();draft.render();assert(menu());assert.equal(draft.closed(),0);find(menu(),n=>n.type==='button'&&text(n)==='Cancel').props.onClick();draft.render();assert(!menu());assert.equal(draft.closed(),0);
  closeButton().props.onClick();draft.render();find(draft.root(),n=>n.type==='FadingDialog').props.onRequestClose();draft.render();assert(!menu());assert.equal(draft.closed(),0);
  closeButton().props.onClick();draft.render();find(menu(),n=>n.type==='button'&&text(n)==='Discard').props.onClick();assert.equal(draft.closed(),1);
  const zero=editor(channel,true,undefined,{estimatedDeliveryFeeCents:undefined});assert.equal(zero.field('Delivery fee (CA$)').value,'0.00');assert(text(zero.step()).includes('Item + delivery: CA$14.95'));
  zero.set('Delivery fee (CA$)','3.25');assert(text(zero.step()).includes('Item + delivery: CA$18.20'));
  zero.set('Offer price (CA$)','20.00');assert(text(zero.step()).includes('Item + delivery: CA$23.25'));
  zero.set('Delivery fee (CA$)','-1');assert(text(zero.step()).includes('Item + delivery: —'));
  zero.set('Delivery fee (CA$)','0');assert(text(zero.step()).includes('Item + delivery: CA$20.00'));
  zero.control('FilterInteraction','Delivery method').onChange('seller_delivery');zero.render();assert.equal(zero.field('Delivery fee (CA$)').value,'0');
  const b=editor(channel,true);assert.equal(b.wizard().props.offerTheme,channel);assert.equal(b.field('Delivery fee (CA$)').value,'2.50');assert.equal(b.control('FilterInteraction','Delivery method').value,'courier');assert.equal(await b.next(),false);
  b.control('MeetingLocationInput').onSelect({placeId:'FixturePlace123',deliveryAddress:address});b.render();assert.equal(b.control('MeetingLocationInput').value,'10 Fixture Road');assert(!text(b.step()).includes('Street address (number and street)'));assert.equal(b.field('Destination postal code').value,'N6A 1A1');assert(!text(b.step()).includes('Shared postal area'));assert(b.field('Destination postal code').readOnly);assert.equal(await b.next(),false);b.set('Recipient name','Fixture Recipient');b.set('Unit (Optional)','203');b.set('Delivery instructions (Optional)','Fixture entrance');assert.equal(await b.next(),false);b.dates();b.set('Delivery fee (CA$)','3.25');assert(await b.next());const [terms,selection]=await b.send();assert.equal(terms.deliveryFeeCents,325);assert.equal(terms.paymentMethod,'uu_pay');assert.equal(terms.deliveryMethod,'courier');assert.equal(terms.deliveryArea.postalPrefix,'N6A');assert.equal(selection.placeId,'FixturePlace123');assert.equal(selection.unit,'203');assert.equal(selection.instructions,'Fixture entrance');const serialized=JSON.stringify(offerPayload(terms));assert(!serialized.includes('10 Fixture Road'));assert(!serialized.includes('N6A 1A1'));assert(!serialized.includes('Fixture Recipient'));assert(!serialized.includes('FixturePlace123'));assert(!serialized.includes('Fixture entrance'));
  const initial={id:'old-meeting',senderId:'buyer',terms:{itemAmountCents:1495,fulfillment:'on_campus',paymentMode:'external',paymentMethod:'in_person',scheduledAt:new Date().toISOString(),meetupLocation:'Fixture Library'}};
  const s=editor(channel,false,initial);s.control('SegmentedControl').onChange('DELIVERY');s.render();assert.equal(s.wizard().props.steps[0].title,'Counter Offer');assert(!find(s.step(),n=>n.type==='MeetingLocationInput'));assert(!find(s.step(),n=>n.type==='label'&&text(n).includes('Recipient name')));assert.equal(s.control('FilterInteraction','Delivery method').value,'');s.set('Destination city','Fixture City');s.set('Destination postal code or area','BAD');s.dates();s.control('FilterInteraction','Delivery method').onChange('seller_delivery');s.render();assert.equal(await s.next(),false);s.set('Destination postal code or area','N6A 1A1');assert(!text(s.step()).includes('Shared postal area'));assert(await s.next());const [counter,privateSelection]=await s.send();assert.equal(counter.deliveryMethod,'seller_delivery');assert.equal(counter.paymentMethod,'uu_pay');assert.equal(counter.deliveryArea.postalPrefix,'N6A');assert.equal(privateSelection,undefined);assert(!JSON.stringify(offerPayload(counter)).includes('N6A 1A1'));
 }
 const css=fs.readFileSync('components/home/offer-ui.module.css','utf8');assert(css.includes('background: #f1f0f3;'));assert(css.includes(".wizardDialog .fulfillmentSegment button[aria-pressed='true'] { color: #fff; }"));
 assert.equal(requests.length,0);
 // The Agreement's Buyer-only address setup uses the same fields, not a second street input.
 const {AgreementDeliveryAddressDialog}=load('components/home/agreement-delivery-address-dialog.tsx');
 const state={index:0,slots:[],effects:[]};let setupTree,returned=0;
 const props={offer:{id:'fixture-agreement',terms:{fulfillment:'delivery',deliveryArea:{countryCode:'CA',provinceCode:'ON',cityLabel:'Fixture City',postalPrefix:'N6A'}}},variant:'green',onClose(){returned++}};
 function renderSetup(){state.index=0;state.effects=[];current=state;setupTree=AgreementDeliveryAddressDialog(props);current=null;state.effects.forEach(fn=>fn())}
 function fieldSetup(label){const n=find(setupTree,n=>n.type==='label'&&text(n).trim()===label);assert(n,'missing Agreement field '+label);return find(n,n=>n.type==='Input').props}
 renderSetup();assert(!text(setupTree).includes('Street address (number and street)'));assert(text(setupTree).indexOf('Postal code')<text(setupTree).indexOf('Province / territory'));assert(text(setupTree).indexOf('Province / territory')<text(setupTree).lastIndexOf('City'));assert(text(setupTree).lastIndexOf('City')<text(setupTree).indexOf('Unit (Optional)'));
 find(setupTree,n=>n.type==='MeetingLocationInput').props.onSelect({placeId:'FixturePlace123',deliveryAddress:address});renderSetup();assert.equal(fieldSetup('Postal code').value,'N6A 1A1');assert.equal(fieldSetup('Province / territory').value,'ON');assert.equal(fieldSetup('City').value,'Fixture City');
 fieldSetup('Unit (Optional)').onChange({target:{value:'203'}});renderSetup();fieldSetup('Recipient name').onChange({target:{value:'Fixture Recipient'}});renderSetup();
 const save=find(setupTree,n=>n.type==='ShiningButton');assert(!save.props.disabled);await save.props.onClick();assert.equal(returned,1);assert.equal(requests.length,1);assert.equal(requests[0][0],'/api/offers/fixture-agreement/address');assert.equal(requests[0][2].deliverySelection.unit,'203');
 const sideCss=fs.readFileSync('components/client-card.module.css','utf8');assert(sideCss.includes("[data-conversation-channel='shop'] { background:#ffffff0b; border-color:var(--color-shop-green, #008c19); }"));assert(sideCss.includes("[data-conversation-channel='resale'] { background:#ffffff0b; border-color:var(--color-primary-purple, #7c3aed); }"));
 console.log('PASS both-channel Offer draft Cancel / Discard, Agreement address setup and Unit save, selected conversation outline rules (offline only)');
 console.log('PASS real OfferEditor callbacks: Buyer + Seller Counter, Shop + Resale, verified-address fields, missing/invalid data, UU Pay, private/shared payload separation, zero fee fallback, editable fee and live integer-cent subtotal, light segment style (offline renderer only)')
})().catch(e=>{console.error(e);process.exitCode=1})
