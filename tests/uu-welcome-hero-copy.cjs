const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const filename = 'components/listings/welcome-hero.tsx'
const source = fs.readFileSync(filename, 'utf8')
let reduced = null
const requests = []
const jsx = (type, props, key) => ({ type, props: props || {}, key })
const Fragment = Symbol('Fragment')
const ShiningButton = Symbol('ShiningButton')
const Link = Symbol('Link')
const MaskedHeading = Symbol('MaskedHeading')
const TextType = Symbol('TextType')
let dynamicCalls = 0
const mocks = {
  'react/jsx-runtime': { jsx, jsxs: jsx, Fragment },
  react: { useCallback: fn => fn, useState: v => [v, () => {}] },
  'next/dynamic': { __esModule: true, default: () => dynamicCalls++ === 0 ? MaskedHeading : TextType },
  '@/components/animata/button/shining-button': { __esModule: true, default: ShiningButton },
  '@/components/auth/auth-modal': { useAuthModal: () => ({openAuth: request => requests.push(request)}) },
  '@ui/link/link': { Link },
  './welcome-announcements': {WelcomeAnnouncements: Symbol('WelcomeAnnouncements')},
  './market-brand-mark': {MarketBrandMark: Symbol('MarketBrandMark')},
  './use-home-reduced-motion': {useHomeReducedMotion: () => reduced},
  './welcome-hero.module.css': {__esModule:true, default: new Proxy({}, {get: (_, key) => String(key)})},
}
const mod = {exports:{}}
const result = ts.transpileModule(source, {fileName: filename, compilerOptions:{module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.ReactJSX, esModuleInterop:true}, reportDiagnostics:true})
assert.equal(result.diagnostics.filter(x=>x.category===ts.DiagnosticCategory.Error).length,0)
vm.runInNewContext(result.outputText, {exports:mod.exports, module:mod, require:id=>{assert(Object.hasOwn(mocks,id),id);return mocks[id]}})
const {WelcomeHero}=mod.exports
function nodes(tree, pred){if(Array.isArray(tree))return tree.flatMap(x=>nodes(x,pred));if(!tree||typeof tree!=='object')return [];return [...(pred(tree)?[tree]:[]),...nodes(tree.props?.children,pred)]}
const visual = jsx('div', {children:'original visual'})
for(reduced of [null,false,true]){
  const tree=WelcomeHero({visual,ticket:reduced===true})
  const h=nodes(tree,n=>n.type==='h1')[0]
  assert.equal(h.props['aria-label'],'Find the usual. Discover the unusual.')
  const lines=nodes(h,n=>n.type===MaskedHeading)
  if(reduced!==null){assert.deepEqual(Array.from(lines,n=>n.props.text),['Find the usual.','Discover the unusual.']);assert(lines.every(n=>n.props.reveal===(reduced?'none':'rise')))}
  const subtitle=nodes(tree,n=>n.props?.className==='subtitle')[0]
  assert.equal(subtitle.props['aria-label'],'A marketplace for everyday essentials, unexpected finds, and local shops.')
  const buttons=nodes(tree,n=>n.type===ShiningButton)
  assert.equal(buttons.length,1)
  assert.equal(nodes(tree,n=>n.type===mocks['./welcome-announcements'].WelcomeAnnouncements).length,1)
  requests.length=0;buttons[0].props.onClick()
  assert.equal(JSON.stringify(requests),JSON.stringify([{mode:'signin',intent:'login'}]))
  if(reduced===null){assert.deepEqual(Array.from(nodes(h,n=>n.type==='span'),n=>n.props.children),['Find the usual.','Discover the unusual.'])}
  assert.equal(nodes(tree,n=>n===visual).length,1)
}
const css=fs.readFileSync('components/listings/welcome-hero.module.css','utf8')
assert(!css.includes('.joinAction'))
assert(/\.copy\s*\{[^}]*container-type:\s*inline-size/.test(css))
assert(/font-size:\s*min\(76px, 8\.3cqi\)/.test(css))
assert(/\.headline > span,[\s\S]*?\.masked-heading__measure\)[\s\S]*?white-space:\s*nowrap/.test(css))
console.log('PASS actual WelcomeHero offline render: new copy, reduced motion branches, original visual slot, two intentional headline rows and only original signin action; no browser/auth/network')
