const assert = require('assert/strict')
const fs = require('fs')
const ts = require('typescript')
const path = require('path')
const cache = new Map()
function load(file) {
  if (cache.has(file)) return cache.get(file).exports
  const mod = { exports: {} }; cache.set(file, mod)
  const result = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } })
  new Function('require', 'module', 'exports', result.outputText)(name => load(path.join(path.dirname(file), name + '.ts')), mod, mod.exports)
  return mod.exports
}
const { inboxDateGroup, inboxGroups, inboxPresentation } = load('lib/notification-inbox-presentation.ts')
// Check the actual TypeScript return type, not just transpiled runtime output.
const config = ts.readConfigFile('tsconfig.json', ts.sys.readFile)
assert.equal(config.error, undefined)
const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, process.cwd())
assert.equal(parsed.errors.length, 0)
const helperPath = path.resolve('lib/notification-inbox-presentation.ts')
const program = ts.createProgram([helperPath], { ...parsed.options, noEmit: true, incremental: false })
const source = program.getSourceFile(helperPath)
assert(source)
const checker = program.getTypeChecker()
const declaration = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'inboxPresentation')
assert(declaration)
const signature = checker.getSignatureFromDeclaration(declaration)
assert(signature)
const returnType = checker.getReturnTypeOfSignature(signature)
const iconProperty = returnType.getProperty('icon')
assert(iconProperty)
const iconType = checker.getTypeOfSymbolAtLocation(iconProperty, declaration)
assert(iconType.isUnion(), 'icon must not widen to string')
assert.deepEqual(iconType.types.map(type => type.value).sort(), ['listing','message','offer','order','system'])
console.log('PASS TypeScript icon return type is exactly the five supported keys')
const now = new Date(2026, 10, 2, 1, 0).getTime()
const today = new Date(2026, 10, 2, 0, 0).toISOString()
const yesterday = new Date(2026, 10, 1, 23, 59).toISOString()
const earlier = new Date(2026, 9, 31, 23, 59).toISOString()
assert.equal(inboxDateGroup(today, now), 'Today')
assert.equal(inboxDateGroup(yesterday, now), 'Yesterday')
assert.equal(inboxDateGroup(earlier, now), 'Earlier')
assert.equal(inboxDateGroup('invalid', now), 'Earlier')
const destination = { section: 'messages', destination: 'selling', conversationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }
const item = { id: '1', created_at: today, read_at: null, event_type: 'new_message', destination, subjectTitle: 'Economics Notes', counterpartName: 'Example Buyer' }
const rows = [item, {...item, id: '2', created_at: yesterday}, {...item, id: '3', created_at: earlier}, {...item, id: '4', created_at: earlier}]
const groups = inboxGroups(rows, now)
assert.deepEqual(groups.map(g => [g.label, g.items.length]), [['Today',1],['Yesterday',1],['Earlier',2]])
assert.deepEqual(groups.flatMap(g => g.items), rows)
assert.deepEqual(inboxGroups([], now), [])
assert.deepEqual(inboxGroups([rows[0],rows[1],rows[0]], now).flatMap(g => g.items), [rows[0],rows[1],rows[0]])
assert.equal(inboxPresentation(item).title, 'New message from Example Buyer')
assert.equal(inboxPresentation(item).body, 'Example Buyer sent you a message about Economics Notes.')
assert.equal(inboxPresentation(item).path, 'Messages › Selling')
assert.equal(inboxPresentation(item).icon, 'message')
assert.equal(inboxPresentation({...item, event_type:'incoming_offer'}).icon, 'offer')
assert.equal(inboxPresentation({...item, counterpartName: undefined}).title, 'New message')
assert.equal(inboxPresentation({...item, destination:{section:'orders',destination:'sales',orderId:'bad'}}).path, null)
assert.equal(inboxPresentation({...item, event_type:'order_completed', destination:{section:'orders',destination:'purchases',orderId:destination.conversationId}}).path, 'Orders › Buying')
const view = fs.readFileSync('components/notifications/notifications-view.tsx','utf8')
assert(view.includes('inboxGroups(feed.notifications, now)'))
assert(view.includes('className={styles.unreadDot} data-read={Boolean(item.read_at)'))
assert(view.includes('selectionMode && ('))
assert(view.includes('if (!item.read_at) await markRead(item)'))
assert(view.includes('widthMode="full" showArrow={false}'))
assert(!view.includes('Open in app'))
console.log('PASS inbox local calendar grouping, stable page order, real sender/subject/path, historical fallback, visual read/selection contracts; no browser or network')

// Execute actual NotificationContent event callbacks with a small hook/JSX harness.
// No browser, no API network, no real account state.
const callbackCalls = []
const items = [item, {...item, id:'2'}, {...item, id:'3', read_at: today}]
let hookSlots = [], hookCursor = 0, failRead = false, failAll = false, holdRead = null
let state
const marker = name => Object.assign(() => null, {displayName:name})
const button = marker('ShiningButton'), dialog = marker('FadingDialog'), tabs = marker('SegmentedControl')
const jsx = (type, props) => ({type, props: props || {}})
const reactMock = {
  useEffect: () => {},
  useState: initial => {
    const i = hookCursor++
    if (!(i in hookSlots)) hookSlots[i] = typeof initial === 'function' ? initial() : initial
    return [hookSlots[i], value => { hookSlots[i] = typeof value === 'function' ? value(hookSlots[i]) : value }]
  },
  useRef: initial => {
    const i = hookCursor++
    if (!(i in hookSlots)) hookSlots[i] = {current:initial}
    return hookSlots[i]
  },
}
const viewModule = {exports:{}}
const viewJs = ts.transpileModule(view,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2020}}).outputText
new Function('require','module','exports',viewJs)(name => {
  if (name === 'react') return reactMock
  if (name === 'react/jsx-runtime') return {jsx,jsxs:jsx,Fragment:'fragment'}
  if (name === 'framer-motion') return {AnimatePresence:marker('AnimatePresence'),m:{span:'span'},useReducedMotion:()=>true}
  if (name === 'lucide-react') return new Proxy({}, {get:(_,key)=>marker(key)})
  if (name.endsWith('.css')) return new Proxy({}, {get:(_,key)=>key === '__esModule' ? true : key === 'default' ? new Proxy({}, {get:(_,k)=>k}) : key})
  if (name === './notification-state') return {useNotifications:()=>state}
  if (name === '@/lib/notification-inbox-presentation') return {inboxGroups,inboxPresentation}
  if (name === '@/lib/notification-category') return load('lib/notification-category.ts')
  if (name === '@/components/animata/button/shining-button') return {default:button}
  if (name === '@/components/ui/fading-dialog') return {FadingDialog:dialog}
  if (name === '@/components/ui/segmented-control') return {SegmentedControl:tabs}
  if (name === '@/lib/listings-api') return {marketplaceRequest:async (url,method,body)=>{
    assert.equal(url,'/api/notifications'); assert.equal(method,'POST'); callbackCalls.push(body)
    if (failAll && body.action === 'markAllRead') throw Error('mock write failed')
    return {unreadCount:1}
  }}
  return new Proxy({}, {get:(_,key)=>marker(key)})
},viewModule,viewModule.exports)
function resetCallbacks(unread=2) {
  hookSlots=[]; hookCursor=0; callbackCalls.length=0; failRead=false; failAll=false; holdRead=null
  state={feed:{notifications:items,unreadCount:unread}, markRead:async n=>{
    callbackCalls.push({id:n.id}); if (holdRead) await holdRead; if (failRead) throw Error('mock write failed'); return {...n,read_at:today}
  }, loading:false, refreshing:false,error:'', more:false, refresh:async()=>{}, setError:e=>{state.error=e}, setFeed:fn=>{state.feed=fn(state.feed)},setMore:()=>{},version:{current:0},mounted:{current:true},category:'',status:'unread',setStatus:()=>{},setFilters:()=>{},pagesLoaded:{current:1},ownerRef:{current:'qa'},isDemo:false,workspaceError:''}
}
function render() { hookCursor=0; const node=viewModule.exports.NotificationsView(); return node.type(node.props) }
function flat(node) { if (Array.isArray(node)) return node.flatMap(flat); if (!node || typeof node!=='object') return []; return [node,...flat(node.props?.children)] }
function label(node) { const children=node?.props?.children; return Array.isArray(children)?children.filter(c=>typeof c==='string').join(''):typeof children==='string'?children:'' }
function find(tree, predicate) { const node=flat(tree).find(predicate); assert(node,'Expected control missing'); return node }
function action(tree, text) { return find(tree,n=>n.type===button && label(n)===text) }
function openRow(tree, index=0) { const rows=flat(tree).filter(n=>n.type==='button' && n.props['aria-label']?.startsWith('Open notification:')); assert(rows[index]); rows[index].props.onClick() }
const turn = ()=>new Promise(resolve=>setImmediate(resolve))
;(async()=>{
  resetCallbacks(); let tree=render(); openRow(tree); tree=render(); assert.equal(callbackCalls.length,0)
  find(tree,n=>n.props['aria-label']==='Close notification detail').props.onClick(); tree=render(); assert(!flat(tree).some(n=>n.type===dialog)); assert.equal(callbackCalls.length,0)
  openRow(tree); tree=render(); find(tree,n=>n.type===dialog).props.onRequestClose(); assert.equal(callbackCalls.length,0)
  tree=render(); openRow(tree); tree=render(); failRead=true; action(tree,'Done').props.onClick(); await turn(); tree=render(); assert.deepEqual(callbackCalls,[{id:'1'}]); assert(flat(tree).some(n=>n.props.role==='alert')); assert(flat(tree).some(n=>n.type===dialog))
  failRead=false; let release; holdRead=new Promise(resolve=>{release=resolve}); const done=action(tree,'Done'); done.props.onClick(); done.props.onClick(); assert.deepEqual(callbackCalls,[{id:'1'},{id:'1'}]); tree=render(); assert.equal(action(tree,'Saving…').props.disabled,true); find(tree,n=>n.type===dialog).props.onRequestClose(); assert(flat(render()).some(n=>n.type===dialog)); release(); await turn(); assert(!flat(render()).some(n=>n.type===dialog))
  resetCallbacks(); tree=render(); openRow(tree,2); action(render(),'Done').props.onClick(); await turn(); assert.equal(callbackCalls.length,0)
  resetCallbacks(); tree=render(); assert(!flat(tree).some(n=>n.type===button && /Mark (all )?as read/.test(label(n)))); assert(!flat(tree).some(n=>n.type==='input' && n.props.type==='checkbox')); find(tree,n=>n.props['aria-label']==='Select').props.onClick(); tree=render(); action(tree,'Mark all as read').props.onClick(); tree=render(); assert.equal(callbackCalls.length,0); find(tree,n=>n.type==='button' && label(n)==='Cancel').props.onClick(); tree=render(); assert(!flat(tree).some(n=>n.props['aria-label']==='Confirm mark all as read')); assert.equal(callbackCalls.length,0)
  action(tree,'Mark all as read').props.onClick(); tree=render(); failAll=true; action(tree,'Confirm mark all as read').props.onClick(); await turn(); tree=render(); assert.deepEqual(callbackCalls,[{action:'markAllRead'}]); assert.equal(state.error,'Unable to mark notifications read. Please retry.'); assert(flat(tree).some(n=>n.props['aria-label']==='Confirm mark all as read'))
  failAll=false; action(tree,'Confirm mark all as read').props.onClick(); await turn(); tree=render(); assert(!flat(tree).some(n=>n.props['aria-label']==='Confirm mark all as read')); assert.deepEqual(callbackCalls,[{action:'markAllRead'},{action:'markAllRead'}]);
  resetCallbacks(); tree=render(); find(tree,n=>n.props['aria-label']==='Select').props.onClick(); tree=render(); const boxes=flat(tree).filter(n=>n.type==='input' && n.props.type==='checkbox'); boxes[1].props.onChange({target:{checked:true}}); tree=render(); action(tree,'Mark as read').props.onClick(); await turn(); assert.deepEqual(callbackCalls,[{action:'markRead',ids:['2']}]);
  resetCallbacks(0); tree=render(); assert(!flat(tree).some(n=>n.type===button && /Mark (all )?as read/.test(label(n)))); find(tree,n=>n.props['aria-label']==='Select').props.onClick(); tree=render(); assert.equal(action(tree,'Mark all as read').props.disabled,true); find(tree,n=>n.props['aria-label']==='Done').props.onClick(); assert(!flat(render()).some(n=>n.type===button && /Mark (all )?as read/.test(label(n))));
  const css=fs.readFileSync('components/notifications/notifications-view.module.css','utf8')
  assert.match(css,/\.checkbox \{[^}]*appearance: none;[^}]*border-radius: 50%;/); assert.match(css,/\.checkbox:checked \{[^}]*background:/);
  assert.match(css,/\.rowMeta \{[^}]*display: flex;[^}]*align-items: center;/)
  assert.match(css,/\.unreadDot\[data-read\] \{ visibility: hidden; \}/)
  assert.match(css,/\.report\.report \.reportHeader button:focus-visible \{ outline: none;/)
  assert.match(css,/\.statusTabs \{ height: 48px; min-height: 48px;/)
  console.log('PASS actual inbox callbacks: open/X/Escape no write, Done single ID, retry/duplicate guard, read item no write, global confirm/cancel/failure, selected batch only, hidden outside Select, round native-semantic checkbox, zero disabled; offline renderer only')
})().catch(error=>{console.error(error);process.exitCode=1})
