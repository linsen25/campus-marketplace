const assert = require('assert')
const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')
const migration = read(
  'supabase/migrations/20261203020000_admin_listing_moderation.sql'
)
const api = read('pages/api/admin/listing-moderation.ts')
const ui = read('components/admin/admin-listing-moderation.tsx')
const page = read('pages/admin/index.tsx')

assert.match(migration, /admin_listing_moderation_states/)
assert.match(migration, /admin_listing_moderation_actions/)
assert.match(
  migration,
  /status in \('available','pending','reserved','sold','moderated'\)/
)
assert.match(migration, /active_offer_exists/)
assert.match(migration, /open_order_exists/)
assert.match(migration, /for update/)
assert.match(
  migration,
  /pg_advisory_xact_lock\(hashtextextended\('admin-listing-moderation:'/
)
assert.match(migration, /marketplace_private\.emit_authoritative_notification/)
assert.match(migration, /listing_removed/)
assert.match(migration, /listing_restored/)
assert.match(
  migration,
  /grant execute on function public\.marketplace_admin_listing_moderation_status\(uuid\),public\.marketplace_admin_moderate_listing\(uuid,uuid,text,text\) to uu_admin_operator/
)
assert.doesNotMatch(
  migration,
  /grant execute on function public\.marketplace_admin_moderate_listing\([^\n]+\) to authenticated/
)
assert.match(api, /requireAdminUser/)
assert.match(api, /requireSameOriginWrite/)
assert.match(api, /marketplace_admin_listing_moderation_status/)
assert.match(api, /marketplace_admin_moderate_listing/)
assert.match(api, /viewerId !== user\.id/)
assert.match(api, /code === '42501'/)
assert.match(api, /code === '23505'/)
assert.match(ui, /I confirm this change is appropriate/)
assert.match(ui, /Remove listing/)
assert.match(ui, /Restore listing/)
assert.match(page, /AdminListingModeration/)
console.log(
  'PASS admin listing moderation source/API/UI contracts (not browser)'
)


// Verify the regression fixture exercises the real guard, not an action-ID collision.
const fixture = read('tests/fixtures/admin-listing-moderation-assertions.sql')
const actionIds = Array.from(fixture.matchAll(/\b\w+_action uuid := '([^']+)'/g), m => m[1])
assert.equal(actionIds.length, 5)
assert.equal(new Set(actionIds).size, 5)
assert.match(fixture, /marketplace_admin_moderate_listing\(active_report,blocked_offer_action,/)
assert.match(fixture, /sqlerrm is distinct from 'Listing cannot be removed: active_offer_exists'/)

// Actual component with a small offline hook renderer; no real browser or network.
const ts = require('typescript')
function load(file, deps = {}) {
  const result = ts.transpileModule(read(file), {
    fileName: file, reportDiagnostics: true,
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  })
  assert.equal(result.diagnostics.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0, file)
  const mod = { exports: {} }
  new Function('require', 'module', 'exports', result.outputText)(id => {
    assert.ok(Object.hasOwn(deps, id), id); return deps[id]
  }, mod, mod.exports)
  return mod.exports
}
const validation = load('lib/admin-listing-moderation.ts', {'@/lib/shop-report': load('lib/shop-report.ts')})
const reportId = '10000000-0000-4000-8000-000000000001'
const viewerId = '20000000-0000-4000-8000-000000000002'
const listingId = '30000000-0000-4000-8000-000000000003'
let getFails = true, postFails = true, actualStatus = 'active', requests = []
const status = () => ({ reportId, listingId, status: actualStatus, canRemove: actualStatus === 'active',
  canRestore: actualStatus === 'removed', blockReason: null, removedAt: null, restoredAt: null })
const cache = { clear() {}, async request(path, method, body) {
  requests.push({path,method,body})
  if (method === 'GET') { if (getFails) throw Error('GET failed'); return status() }
  if (method === 'POST') { if (postFails) throw Error('POST unconfirmed'); actualStatus = 'removed'; return status() }
  throw Error('Unexpected request')
} }
let values = [], cursor = 0, effects = []
const eq = (a,b) => !!a && !!b && a.length === b.length && a.every((v,i) => Object.is(v,b[i]))
const hooks = {
  useState(initial) { const i = cursor++; if (!(i in values)) values[i] = initial; return [values[i], v => { values[i] = typeof v === 'function' ? v(values[i]) : v }] },
  useRef(initial) { const i = cursor++; if (!(i in values)) values[i] = {current:initial}; return values[i] },
  useCallback(fn,deps) { const i = cursor++; if (!eq(values[i]?.deps,deps)) values[i] = {fn,deps}; return values[i].fn },
  useEffect(fn,deps) { const i = cursor++; if (!eq(values[i]?.deps,deps)) { const prior = values[i]; effects.push(() => { prior?.cleanup?.(); values[i] = {deps,cleanup:fn()} }) } }
}
const jsx = (type,props) => ({type,props:props||{}})
const Component = load('components/admin/admin-listing-moderation.tsx', {
  react: hooks, 'react/jsx-runtime': {jsx,jsxs:jsx,Fragment:'Fragment'},
  '@/components/animata/button/shining-button': {__esModule:true,default:'ShiningButton'},
  '@/lib/admin-read-cache': {useAdminReadCache:()=>cache},
  '@/lib/admin-listing-moderation': validation,
  './admin-console.module.css': {__esModule:true,default:{}},
}).default
function render() { cursor=0; effects=[]; const tree=Component({reportId,viewerId}); effects.forEach(fn=>fn()); return tree }
function nodes(n) { return Array.isArray(n)?n.flatMap(nodes):n&&typeof n==='object'&&n.props?[n,...nodes(n.props.children)]:[] }
function text(n) { return Array.isArray(n)?n.map(text).join(' '):typeof n==='string'?n:n?.props?text(n.props.children):'' }
function button(tree,label) { const b=nodes(tree).find(n=>n.type==='ShiningButton'&&text(n).trim()===label);assert.ok(b,'Missing '+label);return b }
const tick=()=>new Promise(r=>setImmediate(r))
async function recovery() {
  render(); await tick(); let tree=render(); assert.ok(text(tree).includes('GET failed'))
  getFails=false; button(tree,'Refresh listing status').props.onClick();render();await tick();tree=render()
  assert.ok(text(tree).includes('Not removed by UU'));assert.ok(!text(tree).includes('Publicly available'))
  button(tree,'Remove listing').props.onClick();tree=render()
  nodes(tree).find(n=>n.type==='textarea').props.onChange({target:{value:'Fixture reason'}});tree=render()
  nodes(tree).find(n=>n.type==='input'&&n.props.type==='checkbox').props.onChange({target:{checked:true}});tree=render()
  button(tree,'Remove listing').props.onClick();await tick();tree=render();assert.ok(text(tree).includes('POST unconfirmed'))
  // Simulate a committed request whose response was lost. Refresh must read the server,
  // not resend the removal or invent a success.
  actualStatus='removed';button(tree,'Refresh listing status').props.onClick();render();await tick();tree=render()
  assert.ok(text(tree).includes('Removed from public marketplace'));button(tree,'Restore listing')
  assert.equal(requests.filter(r=>r.method==='POST').length,1)
  assert.equal(requests.filter(r=>r.method==='GET').length,3)
  console.log('PASS moderation component GET/POST recovery, refreshed authority and no duplicate write (offline mock; not browser)')
}
recovery().catch(e=>{console.error(e);process.exitCode=1})
