// Focused pure contract tests. No browser, database, network or payment requests.
const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const ts=require('typescript');
const root=path.resolve(__dirname,'..');const cache=new Map();
function load(rel){const file=path.resolve(root,rel);if(cache.has(file))return cache.get(file).exports;const m={exports:{}};cache.set(file,m);const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{fileName:file,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;const localRequire=(name)=>name.startsWith('@/')?load(name.slice(2)+'.ts'):name.startsWith('.')?load(path.relative(root,path.resolve(path.dirname(file),name+'.ts'))):require(name);new Function('require','module','exports',code)(localRequire,m,m.exports);return m.exports;}
const {offerChangedFields}=load('lib/offer-changes.ts');
const base={paymentMode:'uu_pay',paymentMethod:'uu_pay',fulfillment:'on_campus',itemAmountCents:1495,meetupLocation:'UCC',scheduledAt:'2026-12-16T20:00:00Z',note:''};
assert.deepEqual(offerChangedFields(base,base),[]);
assert.deepEqual(offerChangedFields({...base,itemAmountCents:1595},base),['Price']);
assert.deepEqual(offerChangedFields({...base,paymentMode:'external',paymentMethod:'in_person'},base),['Payment method']);
assert.deepEqual(offerChangedFields({...base,paymentMode:'external',paymentMethod:'interac_etransfer'},{...base,paymentMode:'external',paymentMethod:'in_person'}),['Payment method']);
assert.deepEqual(offerChangedFields({...base,meetupLocation:' ucc '},base),[]);
assert.deepEqual(offerChangedFields({...base,meetingLocationDetail:'North door'},base),['Location details']);
const {mergeMessageTimeline,groupMessageTimeline}=load('lib/message-timeline-preview.ts');
const row=(id,status,createdAt)=>({id,status,createdAt,sharedAgreement:{buyerConfirmedAt:null,sellerConfirmedAt:null,buyerReady:false,sellerReady:false,blockReason:null}});
const a=row('a','Active','2026-12-01T01:00:00Z'),b=row('b','Active','2026-12-01T02:00:00Z');
let timeline=mergeMessageTimeline([],[],[],true,[a,b],[]);
assert.equal(timeline.filter(x=>x.kind==='pending-agreement').length,1);assert.equal(timeline.find(x=>x.kind==='pending-agreement').offer.id,'b');
assert.equal(groupMessageTimeline(timeline).filter(x=>x.kind==='pending-agreement').length,1);
const accepted={...b,status:'Accepted'};const agreement={id:'order-1',offerId:b.id,createdAt:'2026-12-01T03:00:00Z'};
timeline=mergeMessageTimeline([],[],[],true,[{...a,status:'Closed'},accepted],[agreement]);assert.equal(timeline.filter(x=>x.kind==='pending-agreement').length,0);assert.equal(timeline.filter(x=>x.kind==='agreement').length,1);
console.log('PASS: 10 focused Changed / Agreement timeline assertions (no DB/browser).');
