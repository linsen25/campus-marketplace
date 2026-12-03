const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const path = 'components/velora/expandable-card.tsx'
const source = fs.readFileSync(path, 'utf8')
const card = fs.readFileSync('components/listings/welcome-resale-card.tsx', 'utf8')
const css = fs.readFileSync('components/velora/expandable-card.module.css', 'utf8')
assert.match(card, /marketLayout: true, opaqueMediaEntrance: true, demo: true/)
assert.match(fs.readFileSync('components/listings/published-listing-card.tsx','utf8'), /opaqueMediaEntrance=\{opaqueMediaEntrance\}/)
assert.match(css, /\.opaqueOpeningMedia\s*\{\s*opacity:\s*1\s*!important;\s*\}/)
const result = ts.transpileModule(source, {fileName:path, compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,esModuleInterop:true}, reportDiagnostics:true})
assert.equal(result.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0)
const jsx=(type,props,key)=>({type,props:props||{},key})
let states=[], refs=[], si=0, ri=0, reduced=false
const react={useState:init=>{const i=si++; if(!(i in states))states[i]=typeof init==='function'?init():init;return [states[i],v=>{states[i]=typeof v==='function'?v(states[i]):v}]},useRef:v=>{const i=ri++;if(!(i in refs))refs[i]={current:v};return refs[i]},useCallback:f=>f,useEffect:()=>{},useId:()=>':test:'}
const mocks={
  'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'fragment'},react,
  'react-dom':{createPortal:node=>node},
  'classnames':{__esModule:true,default:(...args)=>args.filter(Boolean).join(' ')},
  'motion/react':{AnimatePresence:'presence',motion:{div:'motion-div',span:'motion-span'},useIsPresent:()=>true,useReducedMotion:()=>reduced},
  '@/components/animata/button/shining-button':{__esModule:true,default:'button'},
  '@/lib/listing-layout-motion':{listingLayoutTransition:r=>r?{duration:0}:{type:'spring',stiffness:320,damping:32}},
  '@/utils/browser':{getScrollLockPadding:()=>0},
  './expandable-card.module.css':{__esModule:true,default:new Proxy({}, {get:(_,k)=>String(k)})},
}
const mod={exports:{}}
vm.runInNewContext(result.outputText,{module:mod,exports:mod.exports,require:id=>{assert(Object.hasOwn(mocks,id),id);return mocks[id]},document:{body:{}},window:{matchMedia:()=>({matches:reduced})}})
const Component=mod.exports.ExpandableCard
function all(tree,pred){if(Array.isArray(tree))return tree.flatMap(t=>all(t,pred));if(!tree||typeof tree!=='object')return [];return [...(pred(tree)?[tree]:[]),...all(tree.props?.children,pred)]}
function render(props){si=0;ri=0;return Component({title:'CA$45',expandedTitle:'Chair',media:'media',children:'details',marketLayout:true,...props})}
for(const mode of [false,true])for(const motion of [false,true]){
  states=[];refs=[];reduced=motion
  let tree=render({opaqueMediaEntrance:mode})
  states[2]=true // mounted; no actual DOM effects in this harness
  tree=render({opaqueMediaEntrance:mode})
  const trigger=all(tree,n=>n.props['data-slot']==='expandable-card')[0]
  trigger.props.onClick()
  tree=render({opaqueMediaEntrance:mode})
  const dialog=all(tree,n=>n.props.role==='dialog')[0]
  assert(dialog);assert.equal(dialog.props.initial.opacity,mode?1:0)
  assert.equal(dialog.props.animate.opacity,1);assert.equal(dialog.props.exit.opacity,0)
  const backdrop=all(tree,n=>n.props.className==='backdrop')[0]
  assert.equal(backdrop.props.initial.opacity,0);assert.equal(backdrop.props.transition.duration,motion?0:0.4)
  // ScrollArea is a real component passed as JSX; its children contain the shared media node.
  const media=all(tree,n=>n.type==='motion-div'&&n.props.layoutId==='media-:test:')[0]
  assert(media);assert.equal(media.props.className.includes('opaqueOpeningMedia'),mode)
  assert.equal(media.props.transition.duration,motion?0:undefined)
  media.props.onLayoutAnimationComplete()
  tree=render({opaqueMediaEntrance:mode})
  const settled=all(tree,n=>n.type==='motion-div'&&n.props.layoutId==='media-:test:')[0]
  assert(settled);assert(!settled.props.className.includes('opaqueOpeningMedia'))
}
console.log('PASS actual ExpandableCard offline render: opt-in opaque entrance, normal default, reduced motion, shared media layout and settled class cleanup; no browser/projection engine')
