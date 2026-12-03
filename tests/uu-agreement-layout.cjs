// Actual component render/callback contract in an offline renderer. No network or DB.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const path = require('node:path')
const root = path.resolve(__dirname, '..')
const jsx = (type, props, key) => ({ type, props: props || {}, key })
const Fragment = Symbol('Fragment')
let slots = [], pos = 0, effects = []
const react = {
  useState(initial) {
    const index = pos++
    if (!(index in slots)) slots[index] = initial
    return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value }]
  },
  useRef(initial) { return { current: initial } },
  useEffect(fn) { effects.push(fn) },
}
const mock = name => { const f = () => null; Object.defineProperty(f, 'name', { value: name }); return f }
const icons = new Proxy({}, { get: (_, name) => mock(String(name)) })
const style = new Proxy({}, { get: (_, name) => String(name) })
const btn = mock('ShiningButton')
let calls = [], response, fail = false
function transpile(file, resolve) {
  const source = fs.readFileSync(path.join(root,file),'utf8')
  const out = ts.transpileModule(source, { fileName:file, reportDiagnostics:true, compilerOptions:{
    target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.ReactJSX,
    esModuleInterop:true,
  }})
  assert(!out.diagnostics.some(d => d.category === ts.DiagnosticCategory.Error))
  const mod = { exports:{} }
  new Function('require','module','exports',out.outputText)(resolve,mod,mod.exports)
  return mod.exports
}
const shared = {
  'react':react, 'react/jsx-runtime':{jsx,jsxs:jsx,Fragment},
  'lucide-react':icons, '@/components/animata/button/shining-button':btn,
  '@/components/ui/fading-dialog':{FadingDialog:mock('FadingDialog')},
  '@/components/listings/listing-media':{ListingMedia:mock('ListingMedia')},
  '@/components/ui/data-loading-skeletons':{LoadingLine:mock('LoadingLine')},
  '@/components/ui/action-row':{ActionRow:mock('ActionRow')},
  '@/lib/offer-amount':{offerAmount:n=>`CA$${(n/100).toFixed(2)}`},
  '@/lib/offer-payment-method':{offerPaymentLabel:()=> 'Pay by UU'},
  '@/lib/offer-delivery-dates':{displayDeliveryDate:v=>v||'Not recorded'},
  '@/lib/offer-economics':transpile('lib/offer-economics.ts',()=>{throw Error('Unexpected dependency')}),
  '@/lib/order-agreement-print':{openAgreementPrint:()=>false},
  '@/lib/order-flow-api':{readOrderFlow:()=>{throw Error('Unexpected Order read')}},
  '@/lib/orders-api':{getOrders:()=>{throw Error('Unexpected Order read')}},
  '@/lib/offers-api':{getOwnOfferDeliveryAddress:async id=>{calls.push(id); if(fail) throw Error('test failure'); return response}},
  './offer-editor':{OfferEditor:mock('OfferEditor')},
  './offer-timeline-card':{OfferTimelineCard:mock('OfferTimelineCard')},
  './agreement-setup-dialog':{AgreementSetupDialog:mock('AgreementSetupDialog')},
  './agreement-delivery-address-dialog':{AgreementDeliveryAddressDialog:mock('AgreementDeliveryAddressDialog')},
}
const resolve = name => {
  if (name.endsWith('.css')) return { __esModule:true, default:style }
  if (Object.hasOwn(shared,name)) return shared[name]
  throw Error('Unexpected dependency: '+name)
}
const summaries = transpile('components/home/offer-ui.tsx',resolve)
shared['./offer-ui'] = summaries
const {SharedAgreementDialog} = transpile('components/home/agreement-card.tsx',resolve)
const nodes = (tree, predicate, result=[]) => {
  if (Array.isArray(tree)) tree.forEach(t=>nodes(t,predicate,result))
  else if (tree && typeof tree==='object') {
    if(predicate(tree)) result.push(tree)
    nodes(tree.props?.children,predicate,result)
  }
  return result
}
const strings = tree => {
  if (Array.isArray(tree)) return tree.map(strings).join(' ')
  if (tree && typeof tree==='object') return strings(tree.props?.children)
  return typeof tree==='string'||typeof tree==='number'?String(tree):''
}
const named = (tree,name) => nodes(tree,x=>x.type?.name===name)
const render = (fn,props,reset=true) => { if(reset)slots=[]; pos=0; effects=[]; return fn(props) }
const terms = {fulfillment:'delivery',itemAmountCents:1495,currency:'CAD',note:'',paymentMode:'uu_pay',paymentMethod:'uu_pay',deliveryFeeCents:500,deliveryMethod:'courier',dispatchDate:'2026-12-18',estimatedArrivalDate:'2026-12-20',deliveryArea:{countryCode:'CA',cityLabel:'Example city',provinceCode:'ON',postalPrefix:'N6A'}}
const offer = {id:'offer-A',buyerId:'buyer',sellerId:'seller',status:'Active',updatedAt:'test',terms,sharedAgreement:{buyerReady:true,sellerReady:true,deliveryAddressReady:true,blockReason:null,buyerConfirmedAt:null,sellerConfirmedAt:null}}
const props = {offer,listing:{title:'Item',photoUrls:[],provenance:{channel:'shop'}},viewerId:'buyer',loading:false,onClose(){},async onConfirm(){},async onRefresh(){}}
async function main() {
  for(const channel of ['shop','resale']) {
    const p={...props,listing:{...props.listing,provenance:{channel}}}
    const buyerTree=render(SharedAgreementDialog,p)
    assert(strings(buyerTree).includes('Delivery details'))
    assert(strings(buyerTree).includes('Payment summary'))
    assert(strings(buyerTree).includes('does not charge'))
    assert.equal(named(buyerTree,'BuyerAddressPreview').length,1)
    const preview=named(buyerTree,'BuyerAddressPreview')[0]
    assert.equal(preview.props.variant,channel==='shop'?'green':'purple')
    const sellerTree=render(SharedAgreementDialog,{...p,viewerId:'seller'})
    assert.equal(named(sellerTree,'BuyerAddressPreview').length,0)
    assert(strings(sellerTree).includes('Buyer delivery area'))
    assert.equal(calls.length,0)
    assert.equal(named(render(SharedAgreementDialog,{...p,offer:{...offer,sharedAgreement:{...offer.sharedAgreement,deliveryAddressReady:false}}}),'BuyerAddressPreview').length,0)
    const meeting=render(SharedAgreementDialog,{...p,offer:{...offer,terms:{fulfillment:'on_campus',itemAmountCents:1495,scheduledAt:'2026-12-18T12:00:00Z',meetupLocation:'Library',meetingLocationDetail:'Door',note:'',paymentMode:'external',paymentMethod:'in_person'}}})
    assert(strings(meeting).includes('Meeting details'))
    assert(!strings(meeting).includes('Delivery destination'))
    assert.equal(named(meeting,'BuyerAddressPreview').length,0)
  }
  const parent=render(SharedAgreementDialog,props)
  const preview=named(parent,'BuyerAddressPreview')[0]
  response={street:'123 Test Street',postalCode:'N6A 1A1',provinceCode:'ON',city:'Example city',unit:'203',recipientName:'Test Recipient',phone:'555-0100',instructions:'Test instructions'}
  let tree=render(preview.type,preview.props)
  assert(strings(tree).includes('Loading your private address'))
  const cleanup=effects[0]()
  await new Promise(setImmediate)
  tree=render(preview.type,preview.props,false)
  for(const v of Object.values(response)) assert(strings(tree).includes(v),v)
  assert.deepEqual(calls,['offer-A'])
  cleanup()
  fail=true; tree=render(preview.type,preview.props); effects[0]()
  await new Promise(setImmediate); tree=render(preview.type,preview.props,false)
  assert(strings(tree).includes('Unable to load'))
  assert(!strings(tree).includes(response.street))
  const retry=nodes(tree,n=>n.type===btn)[0]
  retry.props.onClick(); fail=false
  tree=render(preview.type,preview.props,false); effects[0]()
  await new Promise(setImmediate); tree=render(preview.type,preview.props,false)
  assert(strings(tree).includes(response.street))
  // Summary default still contains delivery fee/area for existing Offer/Order callers.
  const defaultTerms=summaries.OfferTermsSummary({terms})
  assert(strings(defaultTerms).includes('Delivery fee'))
  assert(strings(defaultTerms).includes('N6A'))
  const split=summaries.OfferTermsSummary({terms,showItemOffer:false,showDeliveryFee:false,showDeliveryArea:false})
  assert(!strings(split).includes('Delivery fee'))
  assert(!strings(split).includes('N6A'))
  assert(strings(split).includes('Dispatch date'))
  const econ=summaries.OfferEconomicsSummary({terms,buyer:true,accepted:false})
  assert(strings(econ).includes('CA$20.10'))
  assert(strings(econ).includes('Delivery fee'))
  console.log('PASS actual Agreement offline renderer: both channels and roles, Meeting/Delivery split, Buyer-only private read/retry, unchanged shared terms defaults and integer-cent economics; no network/browser')
}
main().catch(e=>{console.error(e);process.exitCode=1})
