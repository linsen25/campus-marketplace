const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const { randomUUID } = require('node:crypto')
const root = path.resolve(__dirname, '..')
function load(rel, resolve) {
  const source = fs.readFileSync(path.join(root, rel), 'utf8')
  const transpiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    reportDiagnostics: true,
  })
  assert.equal(transpiled.diagnostics.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0)
  const module = { exports: {} }
  new Function('require', 'module', 'exports', 'crypto', transpiled.outputText)(resolve, module, module.exports, { randomUUID })
  return module.exports
}
const inventory = {onHandQuantity: 5, reservedQuantity: 1, availableQuantity: 4, lowStockThreshold: 0, revision: 1, updatedAt: '2026-12-03T00:00:00Z'}
let current = {...inventory}, reads = 0, mutations = 0, mode = 'lost', payloads = [], ledger = new Map()
const response = (status, body) => ({ok: status >= 200 && status < 300, status, json: async () => body})
global.fetch = async (url, options) => {
  assert.equal(url, '/api/shop/inventory?listingId=demo-inventory')
  assert.equal(options.method, 'PATCH')
  assert.equal(options.credentials, 'same-origin')
  assert.equal(options.cache, 'no-store')
  assert.equal(options.headers['X-Marketplace-Request'], '1')
  const command = JSON.parse(options.body)
  payloads.push(command)
  if (mode === 'conflict') return response(409, {error:'Inventory changed.'})
  if (mode === 'failure') return response(503, {error:'Unavailable.'})
  if (ledger.has(command.actionId)) return response(200, {...current})
  assert.equal(command.expectedRevision, current.revision)
  current = {...current, onHandQuantity:current.onHandQuantity+command.delta, availableQuantity:current.availableQuantity+command.delta, revision:current.revision+1}
  ledger.set(command.actionId, command)
  mutations++
  if (mode === 'lost') throw new Error('Connection lost after commit')
  if (mode === 'bad-receipt') return response(200, {...current, availableQuantity:999})
  return response(200, {...current})
}
const api=load('lib/shop-inventory-api.ts', name => {
  if (name === '@/lib/listings-api') return {marketplaceRequest: async (url, method) => {
    assert.equal(method, 'GET'); reads++; return {...current}
  }}
  throw new Error('Unexpected API dependency: '+name)
})
let slots=[], cursor=0, effects=[]
const react={
  useState(initial) {const i=cursor++; if (!(i in slots)) slots[i]=typeof initial==='function'?initial():initial; return [slots[i], next=>{slots[i]=typeof next==='function'?next(slots[i]):next}]},
  useRef(initial) {const i=cursor++; if (!(i in slots)) slots[i]={current:initial}; return slots[i]},
  useEffect(effect) {const i=cursor++; if (!(i in slots)) {slots[i]=true;effects.push(effect)}},
}
const jsx=(type, props)=>({type, props:props||{}})
const Button='ShiningButton'
const dialog=load('components/shops/shop-inventory-dialog.tsx',name=>{
  if(name==='react') return react
  if(name==='react/jsx-runtime') return {jsx,jsxs:jsx,Fragment:'fragment'}
  if(name==='@/lib/shop-inventory-api') return api
  if(name==='@/components/animata/button/shining-button') return {__esModule:true,default:Button}
  if(name==='@/components/ui/fading-dialog') return {FadingDialog:'FadingDialog'}
  if(name==='@/components/ui/data-loading-skeletons') return {LoadingLine:'LoadingLine'}
  if(name==='lucide-react') return {Minus:'Minus',Plus:'Plus',X:'X'}
  if(name.endsWith('.module.css')) return {__esModule:true,default:{}}
  throw new Error('Unexpected dialog dependency: '+name)
})
const seen=[]
const props={listing:{id:'demo-inventory',title:'Demo product',inventory:{...inventory}},onSaved:x=>seen.push(x),onClose:()=>{}}
function render(){cursor=0;return dialog.ProductInventoryDialog(props)}
function all(node, predicate, result=[]){if(Array.isArray(node)){for(const child of node)all(child,predicate,result)}else if(node&&typeof node==='object'&&node.props){if(predicate(node))result.push(node);all(node.props.children,predicate,result)}return result}
function one(tree,predicate){const rows=all(tree,predicate);assert.equal(rows.length,1);return rows[0].props}
const submit=tree=>one(tree,n=>n.type==='form').onSubmit({preventDefault(){}})
const submitButton=tree=>one(tree,n=>n.type===Button&&n.props.type==='submit')
const quantity=tree=>one(tree,n=>n.type==='input')
const reloadButton=tree=>one(tree,n=>n.type===Button&&n.props.children==='Reload inventory')
async function main(){
  let tree=render(); assert.equal(submitButton(tree).disabled,true)
  for(const effect of effects.splice(0))effect()
  await new Promise(resolve=>setImmediate(resolve))
  tree=render(); assert.equal(reads,1); assert.equal(submitButton(tree).disabled,false)
  await submit(tree); tree=render()
  assert.equal(mutations,1); assert.equal(submitButton(tree).children,'Retry adjustment'); assert.equal(quantity(tree).disabled,true)
  assert.equal(all(tree,n=>n.type===Button&&n.props.children==='Reload inventory').length,0)
  mode='ok'; await submit(tree); tree=render()
  assert.deepEqual(payloads[1],payloads[0]); assert.equal(mutations,1); assert.equal(seen.at(-1).revision,2)
  assert.equal(submitButton(tree).children,'Save adjustment'); assert.equal(quantity(tree).disabled,false)
  mode='failure';await submit(tree);tree=render();assert.equal(mutations,1);assert.equal(submitButton(tree).children,'Retry adjustment')
  mode='conflict';await submit(tree);tree=render();assert.deepEqual(payloads[3],payloads[2]);assert.equal(submitButton(tree).disabled,true)
  await submit(tree);assert.equal(payloads.length,4)
  await reloadButton(tree).onClick(); await new Promise(resolve=>setImmediate(resolve));tree=render();assert.equal(reads,2);assert.equal(submitButton(tree).disabled,false)
  mode='bad-receipt';await submit(tree);tree=render();assert.equal(mutations,2);assert.equal(submitButton(tree).children,'Retry adjustment')
  mode='ok';await submit(tree);tree=render();assert.deepEqual(payloads[5],payloads[4]);assert.equal(mutations,2);assert.equal(seen.at(-1).revision,3)
  assert.notEqual(payloads[0].actionId,payloads[4].actionId)
  // The harness is offline: no real network, React renderer, database, or browser.
  console.log('PASS inventory retry: fresh read, lost committed receipt, 503 replay, 409 reload gate, malformed receipt, same payload, no duplicate adjustment in mock ledger')
}
main().catch(error=>{console.error(error);process.exitCode=1})
