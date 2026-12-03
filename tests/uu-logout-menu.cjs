const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const root = path.resolve(__dirname, '..')
const src = fs.readFileSync(path.join(root, 'components/home/settings-logout.tsx'), 'utf8')
const css = fs.readFileSync(path.join(root, 'components/home/settings-logout.module.css'), 'utf8')
const code = ts.transpileModule(src, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }, reportDiagnostics: true })
assert.equal(code.diagnostics.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0)
assert.doesNotMatch(src, /ConfirmationDialog|showModal\(/)
// Guard both confirmed legacy strict-context violations; modern motion/react is independent.
for (const rel of ['components/home/settings-logout.tsx','components/home/withdraw-context.tsx']) {
  const source = fs.readFileSync(path.join(root, rel), 'utf8')
  const ast = ts.createSourceFile(rel, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const imports = ast.statements.filter(s => ts.isImportDeclaration(s) && s.moduleSpecifier.text === 'framer-motion')
  const names = imports.flatMap(s => s.importClause?.namedBindings?.elements || []).map(e => (e.propertyName || e.name).text)
  assert.ok(names.includes('m'), rel + ': expected lazy component factory')
  assert.ok(!names.includes('motion'), rel + ': full factory in strict context')
  assert.match(source, /<m\.div\b/)
  assert.doesNotMatch(source, /<motion\.div\b/)
  assert.equal(ts.transpileModule(source, {compilerOptions:{jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2020},reportDiagnostics:true}).diagnostics.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0)
}
assert.match(fs.readFileSync(path.join(root,'layouts/app-layout.tsx'),'utf8'), /<LazyMotion features=\{loadFramerMotionFeatures\} strict=\{true\}>/)
console.log('PASS legacy strict LazyMotion source contracts: both known full-factory sites corrected; strict provider preserved')
assert.match(css, /\.confirmMenu\s*\{[\s\S]*?position: fixed;[\s\S]*?background: #fff;/)
assert.match(css, /\.confirmMenu \.confirm \{ color: #b91c1c; \}/)
function harness(onConfirm, rect = {right: 900, top: 500, bottom: 548}) {
  let hooks = [], i = 0, tree, effects = [], focus = 0
  const handlers = new Map(), windowHandlers = new Map()
  const trigger = {getBoundingClientRect: () => rect, focus: () => focus++}
  const host = {contains: n => n === trigger, querySelector: () => trigger}
  const cancel = {focus: () => focus++}
  const panel = {contains: n => n === cancel, scrollHeight: 106, querySelector: () => cancel}
  const jsx = (type, props) => ({type, props: props || {}})
  const React = {useState(init) {const n = i++; if (!(n in hooks)) hooks[n] = typeof init === 'function' ? init() : init; return [hooks[n], v => {hooks[n] = typeof v === 'function' ? v(hooks[n]) : v}]}, useRef(init) {const n=i++; if (!(n in hooks)) hooks[n]={current:init}; return hooks[n]}, useId(){return 'logout-test'}, useEffect(fn,deps){const n=i++;const old=hooks[n]; if (!old || deps.some((d,k)=>d!==old.deps[k])) {effects.push(()=>{old?.cleanup?.();hooks[n]={deps,cleanup:fn()}})}}}
  const motion = {div:'motion.div'}
  const styles = new Proxy({}, {get:(_, k)=>String(k)})
  const module = {exports:{}}
  const globalDoc = global.document, globalWin = global.window, globalNode = global.Node
  global.document={body:{},addEventListener:(k,fn)=>handlers.set(k,fn),removeEventListener:(k)=>handlers.delete(k)}
  global.window={innerWidth:1024,innerHeight:600,addEventListener:(k,fn)=>windowHandlers.set(k,fn),removeEventListener:(k)=>windowHandlers.delete(k)}
  global.Node=class {}
  const mock = name => {
    if(name==='react') return React
    if(name==='react/jsx-runtime') return {jsx,jsxs:jsx,Fragment:'fragment'}
    if(name==='framer-motion') return {AnimatePresence:'AnimatePresence',m:motion,get motion(){throw Error('Full motion is forbidden under strict LazyMotion')},useReducedMotion:()=>false}
    if(name==='react-dom') return {createPortal: x=>x}
    if(name==='lucide-react') return {ChevronDown:'ChevronDown',LogOut:'LogOut',X:'X'}
    if(name.endsWith('shining-button')) return {default:'ShiningButton'}
    if(name.endsWith('dropdown-motion')) return {dropdownPanelTransition:()=>({duration:0.2})}
    if(name.endsWith('.css')) return {default:styles}
    throw Error('Unexpected dependency '+name)
  }
  // TranspileModule uses the same CommonJS default import convention as the application.
  new Function('require','module','exports',code.outputText)(mock,module,module.exports)
  const findNode=(type,predicate,node)=>{if(!node)return; if(Array.isArray(node)){for(const x of node){const found=findNode(type,predicate,x);if(found)return found}return} if(typeof node!=='object')return; if(node.type===type&&predicate(node.props))return node.props;return findNode(type,predicate,node.props?.children)}
  const find=(type,predicate=()=>true)=>findNode(type,predicate,tree)
  function render(){i=0;effects=[];tree=module.exports.SettingsLogout({onConfirm}); const a=find('span',p=>!!p.ref);if(a)a.ref.current=host;const m=find('motion.div');if(m)m.ref.current=panel; effects.forEach(f=>f());i=0;effects=[];tree=module.exports.SettingsLogout({onConfirm}); return tree}
  function open(){render();find('ShiningButton').onClick({currentTarget:trigger});render()}
  function click(cls){find('button',p=>p.className===cls).onClick()}
  function unmount(){hooks.forEach(h=>h?.cleanup?.());global.document=globalDoc;global.window=globalWin;global.Node=globalNode}
  return {render,find,open,click,handlers,unmount,get focus(){return focus}}
}
const flush = () => new Promise(resolve => setImmediate(resolve))
;(async()=>{
  let calls=0, reveals=0, reject=true
  const h=harness(async()=>{calls++; if(reject)throw new Error('Retry me');return ()=>reveals++})
  h.render();assert.equal(h.find('motion.div'),undefined); h.open(); assert.ok(h.find('motion.div').style.bottom!==undefined); assert.ok(h.focus>0)
  const stale=h.find('button',p=>p.className==='confirm').onClick
  h.click('cancel'); stale(); await flush(); h.render(); assert.equal(calls,0); assert.equal(h.find('motion.div'),undefined)
  h.open();h.handlers.get('keydown')({key:'Escape',preventDefault(){},stopPropagation(){}});h.render();assert.equal(h.find('motion.div'),undefined)
  h.open();h.handlers.get('pointerdown')({target:new global.Node()});h.render();assert.equal(h.find('motion.div'),undefined)
  h.open();h.click('confirm');h.click('confirm');await flush();h.render();assert.equal(calls,1);assert.equal(h.find('p',p=>p.role==='alert').children,'Retry me');assert.equal(h.find('button',p=>p.className==='confirm').disabled,false)
  reject=false;h.click('confirm');h.click('confirm');await flush();h.render();assert.equal(calls,2);assert.equal(h.find('button',p=>p.className==='cancel').disabled,true);h.handlers.get('keydown')({key:'Escape',preventDefault(){},stopPropagation(){}});h.render();assert.ok(h.find('motion.div'))
  await new Promise(r=>setTimeout(r,480));h.render();assert.equal(h.find('motion.div'),undefined);h.find('AnimatePresence').onExitComplete();h.find('AnimatePresence').onExitComplete();assert.equal(reveals,1);h.unmount()
  let resolveConfirm;const a=harness(()=>new Promise(r=>{resolveConfirm=r}),{right:200,top:50,bottom:98});a.open();assert.equal(a.find('motion.div').style.top,104);a.click('confirm');await flush();a.unmount();resolveConfirm(()=>reveals++);await flush();assert.equal(reveals,2)
  console.log('PASS logout menu offline component callbacks: up/down, cancel/outside/Escape, stale click, retry, duplicate guard, success exit, unmount during request; no browser/auth/network')
})().catch(e=>{console.error(e);process.exitCode=1})
