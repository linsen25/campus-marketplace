const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const read = p => fs.readFileSync(p, 'utf8')
const jsx = (type, props) => ({type, props: props || {}})
const mock = () => null
const Button = () => null
const Region = () => null
function* walk(n) { if (Array.isArray(n)) { for (const c of n) yield* walk(c) } else if (n && typeof n === 'object' && n.props) {yield n; yield* walk(n.props.children)} }
function text(n) { return Array.isArray(n) ? n.map(text).join(' ') : typeof n === 'string' ? n : n?.props ? text(n.props.children) : '' }
const transpiled = ts.transpileModule(read('components/listings/content-state-error.tsx'),{reportDiagnostics:true,compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}})
assert.deepEqual(transpiled.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error),[])
const m={exports:{}}
new Function('require','module','exports',transpiled.outputText)(name=>{
  if(name==='react/jsx-runtime')return {jsx,jsxs:jsx}
  if(name==='lucide-react')return {CircleAlert:mock,RefreshCw:mock}
  if(name.endsWith('.module.css'))return new Proxy({}, {get:(_,k)=>k==='__esModule'?false:String(k)})
  if(name.endsWith('/shining-button'))return Button
  if(name==='./workspace-empty')return {ContentStateRegion:Region}
  throw Error(name)
},m,m.exports)
const {ContentReadError,ContentStateError}=m.exports
let called=0
const retry=()=>called++
for(const variant of ['green','purple']) {
 const tree=ContentReadError({title:'Unable to load reviews',message:'Actual request failure',variant,compact:true,onRetry:retry})
 assert.equal(tree.props.role,'alert');assert.equal(tree.props['data-error-variant'],variant)
 assert.match(text(tree),/Actual request failure/)
 const btn=[...walk(tree)].find(x=>x.type===Button)
 assert.equal(btn.props.variant,variant);assert.equal(btn.props.showArrow,false);assert.equal(btn.props.onClick,retry);assert.equal(text(btn).trim(),'Retry');btn.props.onClick()
}
assert.equal(called,2)
assert(![...walk(ContentReadError({message:'No access'}))].some(x=>x.type===Button))
assert([...walk(ContentReadError({onRetry:retry,disabled:true}))].find(x=>x.type===Button).props.disabled)
assert.equal(ContentStateError({children:'Specific error',onRetry:retry}).props.children.props.message,'Specific error')
const expected = {
 'components/listings/market-layout.tsx':['setShopSearchRetry((value) => value + 1)','setReload((current) => current + 1)'],
 'components/shops/shop-page.tsx':['onRetry={reviewData.retry}','onRetry={result.retry}'],
 'components/reviews/product-reviews.tsx':['onRetry={data.retry}','<ReviewListSkeleton />'],
 'components/home/resale-preferences.tsx':['loadedOwner !== owner ? <ContentReadError','<p role="alert">{error}</p>'],
 'components/home/messages-chat.tsx':['onRetry={() => offers.refresh()}','onRetry={() => requests.refresh()}'],
 'components/notifications/notifications-view.tsx':["setError(''); void refresh()",'refreshing && !feed.notifications.length'],
 'components/home/formal-orders.tsx':['onRetry={() => query.retry()}'],
}
for(const [path,parts] of Object.entries(expected)) {const s=read(path);assert(s.includes('<ContentReadError'));for(const part of parts)assert(s.includes(part),path+': '+part)}
assert.match(read('components/notifications/notification-settings.tsx'),/error \? null : \(/)
assert.match(read('components/notifications/use-notification-preferences.ts'),/if \(live.current\) setError\(''\)/)
assert.match(read('hooks/use-formal-orders.ts'),/if \(!data && userId\) setError\(''\)/)
console.log('PASS: shared read error, real message, channel variants, retry callback, no fabricated action, retry/loading source wiring (mock render/source; no browser)')
