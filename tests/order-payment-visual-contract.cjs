// Offline UI contract: render actual TSX with mocked hooks and transport. No browser/Stripe network.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const vm = require('node:vm')
const jsx = (type, props) => ({type, props: props || {}})
const Fragment = Symbol('Fragment')
const ShiningButton = () => null
const DialogCloseButton = () => null
const FadingDialog = () => null
const Elements = () => null
const calls = []
let capability = {data:{paymentMethod:{status:'set'}}, refresh:async()=>{}}
let states = []
let stripeResult = {paymentIntent:{status:'succeeded'}}
let stripeApi = {confirmCardPayment:async(...args)=>{calls.push(args);return stripeResult}}
const react = {
  useState: (initial) => [states.length ? states.shift() : typeof initial==='function' ? initial() : initial, ()=>{}],
  useRef: (current) => ({current}),
  useCallback: (f) => f,
  useEffect: () => {},
  useId: () => "cancel-fixture",
}
function load(file) {
  const text = fs.readFileSync(file,'utf8')
  const out = ts.transpileModule(text,{fileName:file,reportDiagnostics:true,compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}})
  assert.deepEqual(out.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).map(d=>d.messageText),[],file)
  const module = {exports:{}}
  const fake = (name) => {
    if(name==='react') return react
    if(name==='react/jsx-runtime') return {jsx,jsxs:jsx,Fragment}
    if(name==='next/router') return {useRouter:()=>({push:async()=>{}})}
    if(name.includes('shining-button')) return ShiningButton
    if(name.includes('dialog-close-button')) return {DialogCloseButton}
    if(name.includes('fading-dialog')) return {FadingDialog}
    if(name==='@stripe/react-stripe-js') return {Elements,useStripe:()=>stripeApi}
    if(name.includes('use-financial-capabilities')) return {useFinancialCapabilities:()=>capability}
    if(name.includes('stripe-client')) return {getStripeClient:()=>Promise.resolve(stripeApi)}
    if(name.includes('offer-amount')) return {offerAmount:n=>`CA$${(n/100).toFixed(2)}`}
    if(name.includes('offer-payment-method')) return {offerPaymentLabel:()=> 'Pay by UU'}
    if(name.endsWith('.css')) return new Proxy({}, {get:(_,k)=>k==='__esModule'?false:String(k)})
    if(name==='lucide-react') return new Proxy({}, {get:(_,k)=>String(k)})
    return new Proxy({}, {get:(_,k)=>k==='__esModule'?false:()=>null})
  }
  vm.runInNewContext(out.outputText,{module,exports:module.exports,require:fake,console,Promise,Error,crypto:{randomUUID:()=> 'mock'},window:{dispatchEvent:()=>{}},Event:class{}})
  return module.exports
}
function all(node, fn) {
  if(Array.isArray(node))return node.flatMap(n=>all(n,fn))
  if(!node || typeof node!=='object')return []
  return [...(fn(node)?[node]:[]), ...all(node.props?.children,fn)]
}
function text(node) {
  if(Array.isArray(node))return node.map(text).join('')
  if(typeof node==='string' || typeof node==='number')return String(node)
  return node && typeof node==='object'?text(node.props?.children):''
}
const {OrderCampusPayment} = load('components/home/order-campus-payment.tsx')
function order(status,channel='resale',role='buyer',disabled=false,life='open'){
  states=[]
  return OrderCampusPayment({order:{id:'fixture',listingId:'listing',paymentStatus:status,lifecycle:life,listingProvenance:{channel},campusPayment:{itemCents:100,feeCents:1,totalCents:101}},role,onRefresh:async()=>{},onUpdated:()=>{},disabled})
}
const actions=node=>all(node,n=>n.type===ShiningButton).map(n=>({label:text(n),variant:n.props.variant,disabled:!!n.props.disabled}))
for(const channel of ['resale','shop']){
  const variant=channel==='shop'?'green':'purple'
  const processing=actions(order('processing',channel))
  assert.deepEqual(processing.map(x=>x.label),['Resume payment','Refresh payment'])
  assert.equal(processing[0].variant,'outline')
  assert.equal(processing[1].variant,variant)
  assert.deepEqual(actions(order('pending',channel)).map(x=>[x.label,x.variant]),[['Pay by UU',variant]])
  assert.deepEqual(actions(order('failed',channel)).map(x=>[x.label,x.variant]),[['Retry payment',variant]])
  assert.equal(actions(order('paid',channel)).length,0)
  assert.equal(actions(order('processing',channel,'seller')).length,0)
  assert.equal(actions(order('processing',channel,'buyer',false,'cancelled')).length,0)
  assert(actions(order('processing',channel,'buyer',true)).every(x=>x.disabled))
  capability={data:{paymentMethod:{status:'unset'}},refresh:async()=>{}}
  assert.deepEqual(actions(order('pending',channel)).map(x=>[x.label,x.variant]),[['Payments Settings',variant]])
  capability={data:{paymentMethod:{status:'set'}},refresh:async()=>{}}
}
console.log('PASS actual OrderCampusPayment render: unique resume/refresh, pending/retry, role/state guard, Resale/Shop accents')
const {StripeOrderPayment}=load('components/payments/stripe-order-payment.tsx')
;(async()=>{
  for(const variant of ['purple','green']){
    let completed=0
    const busy=[]
    states=[{clientSecret:'synthetic',paymentIntentId:'test'},'']
    const root=StripeOrderPayment({prepare:async()=>{},onComplete:async()=>{completed++},onCancel:()=>{},variant,onBusyChange:v=>busy.push(v)})
    assert.equal(root.type,Elements)
    assert.equal(root.props.options.locale,'en')
    states=[]
    const form=root.props.children.type(root.props.children.props)
    const buttons=all(form,n=>n.type===ShiningButton)
    assert.equal(buttons.length,1)
    assert.equal(buttons[0].props.variant,variant)
    assert.equal(text(buttons[0]),'Pay securely')
    stripeResult={paymentIntent:{status:'succeeded'}}
    const before=calls.length
    await buttons[0].props.onClick()
    assert.equal(completed,1)
    assert.deepEqual(calls[before],['synthetic'])
    assert.deepEqual(busy,[true,false])
    stripeResult={paymentIntent:{status:'processing'}}
    await buttons[0].props.onClick()
    assert.equal(completed,1)
  }
  console.log('PASS actual Stripe form render and mock confirmation: English, one ShiningButton, same secret-only confirmation, no premature completion')
  const {AgreementCard,FadingAgreementResult}=load('components/home/agreement-card.tsx')
  const agreement={id:'fixture',buyerConfirmedAt:'x',sellerConfirmedAt:'x',status:'open',listingTitle:'Item',terms:{itemAmountCents:100,fulfillment:'on_campus'}}
  const props={agreement,onView:()=>{},viewerId:'buyer',channel:'shop'}
  states=[]
  assert.equal(AgreementCard(props).props.className,'card')
  states=[]
  const flat=AgreementCard({...props,onClose:()=>{}})
  assert.equal(flat.props.className,'record')
  assert.equal(actions(flat).find(x=>x.label==='Go to Order').variant,'green')
  const modal=FadingAgreementResult({agreement,userId:'buyer',channel:'resale',onClose:()=>{},onOrder:()=>{}})
  assert.equal(modal.type,FadingDialog)
  assert.equal(all(modal,n=>n.type===AgreementCard).length,1)
  assert.equal(all(modal,n=>n.type===AgreementCard)[0].props.inlineView,true)
  assert.equal(typeof all(modal,n=>n.type===AgreementCard)[0].props.onClose,'function')
  assert.equal(all(modal,n=>n.type==='button').length,0)
  console.log('PASS actual Agreement render: standalone conversation card preserved; result modal flattened with one header close')
  const read=f=>fs.readFileSync(f,'utf8')
  assert(read('components/home/stripe-card-setup.tsx').includes("locale: 'en'"))
  assert(read('components/home/order-payment-ui.module.css').includes('background: #fff'))
  assert(read('components/home/order-stage-page.module.css').includes("cancellationDialog[data-order-channel='shop']"))
  assert(read('components/home/order-flow-cancellation.tsx').includes('variant="red"'))
  console.log('PASS light transaction surface, English card setup, destructive red action retained')
  const {OrderFlowCancellation} = load('components/home/order-flow-cancellation.tsx')
  function cancellation({channel='resale',role='buyer',open=true,confirm=false,reason='buyer_changed_mind',note='',busy=false,status='available',canCancel=true,lifecycle='open',started=false}={}) {
    states=[open,confirm,false,reason,note,busy,'',false]
    return OrderFlowCancellation({order:{id:'fixture',lifecycle,listingProvenance:{channel},snapshot:{listing:{title:'Fixture item'}},v2:{terms:{fulfillment:started?'delivery':'on_campus',deliveryMethod:'seller',paymentMode:'campus'}}},role,flow:{data:{fulfillment:{cancellation:{state:status,canCancel,deliveryStartedAt:started?'2026-01-01':undefined}}}},onRefresh:async()=>{},onUpdated:()=>{},onCancelled:()=>{}})
  }
  for (const channel of ['resale','shop']) {
    const variant=channel==='shop'?'green':'purple'
    const expanded=cancellation({channel})
    const review=all(expanded,n=>n.props?.className==='cancelLayoutColumns')[0]
    const footer=all(review,n=>n.props?.className==='cancelLayoutActions')[0]
    assert(review.props.children.flat(Infinity).includes(footer),'actions must be siblings of both cards')
    assert.deepEqual(actions(footer).map(x=>[x.label,x.variant,x.disabled]),[['Keep Order',variant,false],['Continue','red',false]])
    assert.equal(all(cancellation({channel,open:false}),n=>n.props?.className==='cancelLayoutColumns').length,0)
    const other=all(cancellation({channel,reason:'other'}),n=>n.props?.className==='cancelLayoutActions')[0]
    assert.equal(actions(other)[1].disabled,true)
    const modal=all(cancellation({channel,confirm:true}),n=>n.type===FadingDialog)[0]
    assert.equal(modal.props['data-order-channel'],channel)
    assert.equal(all(modal,n=>n.type===DialogCloseButton).length,1)
    assert.equal(all(modal,n=>n.type==='dl').length,1)
    assert.deepEqual(actions(modal).map(x=>[x.label,x.variant]),[['Keep Order',variant],['Confirm cancellation','red']])
    const seller=all(cancellation({channel,role:'seller',status:'awaiting_seller',canCancel:false}),n=>n.props?.className==='cancelLayoutActions')[0]
    assert.deepEqual(actions(seller).map(x=>[x.label,x.variant]),[['Agree to full refund',variant],['Dispute','red']])
    const refund=all(cancellation({channel,confirm:true,started:true,reason:'seller_fault'}),n=>n.type===FadingDialog)[0]
    assert.equal(actions(refund)[1].label,'Request full refund')
    assert.equal(all(cancellation({channel,canCancel:false}),n=>n.props?.className==='cancelLayoutColumns').length,0)
  }
  console.log('PASS cancellation render: collapsed/expanded, shared footer, channel colors, required Other note, seller response, refund request, white single dialog')
  console.log('PASS offline visual/interaction contracts only; not a real browser, database, or provider test')
})().catch(e=>{console.error(e);process.exitCode=1})
