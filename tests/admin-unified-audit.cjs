const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript')
const root = path.resolve(__dirname, '..'), read = p => fs.readFileSync(path.join(root, p), 'utf8')
function compile(p) {
  const out = ts.transpileModule(read(p), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019, jsx: ts.JsxEmit.ReactJSX }, reportDiagnostics: true })
  assert.equal(out.diagnostics.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0, p)
  return out.outputText
}
function load(p, deps = {}) {
  const mod = { exports: {} }
  vm.runInNewContext(compile(p), { module: mod, exports: mod.exports, require: k => { assert.ok(k in deps, k); return deps[k] } }, { filename: p })
  return mod.exports
}
const actor = '10000000-0000-4000-8000-000000000001', other = '10000000-0000-4000-8000-000000000002'
const id = i => `20000000-0000-4000-8000-${String(i).padStart(12,'0')}`
const t = i => `2026-12-02T07:00:00.${String(i).padStart(6,'0')}+00:00`
const access = { viewerId: actor, audit: true, reports: true, role: 'administrator', platform: true }
const { reportUuid } = load('lib/shop-report.ts')
const helpers = load('lib/admin-audit.ts', { '@/lib/shop-report': load('lib/shop-report.ts') })
const report = (i, at = t(i)) => ({ id: id(i), targetKind: 'product', targetName: 'Product', moderatorId: actor, decision: 'upheld', note: 'Reason', decidedAt: at })
const review = (i, at = t(i)) => ({ id: id(i), reviewId: id(900), actorId: actor, previousStatus: 'visible', nextStatus: 'hidden', note: 'Reason', createdAt: at })
const mail = i => ({id:id(i), at:t(i), actorId:actor, targetKind:'shop', targetName:'Shop', action:'accepted', note:'Provider accepted'})
const source = { report: Array.from({ length: 39 }, (_,i) => report(39-i)), review: Array.from({ length: 31 }, (_,i) => review(50-i)), mail: Array.from({length: 19},(_,i)=>mail(49-i)) }
const raw = (kind, args, acc = access) => {
  const field = kind === 'report' ? 'decidedAt' : kind === 'review' ? 'createdAt' : 'at'
  const rows = source[kind].filter(r => args.p_cursor_at === null || r[field] < args.p_cursor_at || (r[field] === args.p_cursor_at && r.id < args.p_cursor_id)).slice(0,args.p_limit+1)
  const tail = rows[args.p_limit-1]
  return { access: acc, rows: rows.slice(0,args.p_limit), next: rows.length>args.p_limit ? { at:tail[field], id:tail.id } : null }
}
class ListingApiError extends Error { constructor(message, status=400) { super(message); this.status=status } }
let allowed = true, calls = [], failure = '', reviewAccess = access, invalid = false
const handler = load('pages/api/admin/audit.ts', {
  '@/lib/admin-audit': helpers, '@/lib/listing-validation': { ListingApiError },
  '@/lib/server/admin-auth': { requireAdminUser: async () => { if(!allowed) throw new ListingApiError('Sign in.',401); return {id:actor} } },
  '@/lib/supabase/server': { createAdminClient: () => ({ rpc: async(name,args) => {
    calls.push({name,args}); assert.equal(args.p_limit,25)
    const kind = name === 'marketplace_admin_report_audit' ? 'report' : name === 'marketplace_admin_review_audit' ? 'review' : 'mail'
    assert.ok(['marketplace_admin_report_audit','marketplace_admin_review_audit','marketplace_admin_remediation_audit'].includes(name))
    if(failure === kind) return { data:null, error:{code:'42501',message:'internal detail'} }
    const data = raw(kind,args,kind==='review'?reviewAccess:access)
    if(invalid && kind==='review') data.rows[0].id='invalid'
    return { data, error:null }
  } }) }
}).default
async function invoke(query = {}, method = 'GET') {
  const res={code:0,body:null,headers:{},setHeader(k,v){this.headers[k]=v},status(c){this.code=c;return this},json(b){this.body=b;return this}}
  await handler({method,query},res); assert.match(res.headers['Cache-Control'], /no-store/); return res
}
async function main() {
  assert.equal((await invoke({},'POST')).code,405)
  allowed=false; assert.equal((await invoke()).code,401); allowed=true
  for(const query of [{reportAt:t(1)},{reportId:id(1)},{reviewAt:['x'],reviewId:id(1)},{reviewAt:'2026-12-02',reviewId:id(1)},{foo:'x'}]) assert.equal((await invoke(query)).code,400)
  assert.equal(calls.length,0)
  let cursor=null, seen=[], pages=0
  do {
    const q={}; for(const k of ['report','review','mail']) if(cursor?.[k]) { q[`${k}At`]=cursor[k].at; q[`${k}Id`]=cursor[k].id }
    const result=await invoke(q); assert.equal(result.code,200); assert.equal(result.body.access.viewerId,actor)
    assert.ok(result.body.rows.length<=25); seen.push(...result.body.rows); cursor=result.body.next; pages++
    assert.ok(pages<=4)
  } while(cursor)
  assert.equal(pages,4); assert.equal(seen.length,89); assert.equal(new Set(seen.map(r=>`${r.source}:${r.id}`)).size,89)
  for(let i=1;i<seen.length;i++) assert.ok(helpers.compareAudit(seen[i-1],seen[i])<0)
  assert.equal(seen[0].at,t(50)); assert.equal(seen.at(-1).at,t(1))
  // Same UUID/time in independent sources must remain distinct; microsecond ordering is retained.
  assert.ok(seen.some(r=>r.source==='report'&&r.id===id(25))); assert.ok(seen.some(r=>r.source==='review'&&r.id===id(25)))
  assert.ok(helpers.compareAudit({source:'report',id:id(1),at:t(999)},{source:'review',id:id(2),at:t(998)})<0)
  assert.ok(helpers.compareAudit({source:'report',id:id(1),at:'2026-12-02T02:00:00.000999-05:00'},{source:'review',id:id(2),at:t(998)})<0)
  failure='review'; let r=await invoke(); assert.equal(r.code,403); assert.ok(!JSON.stringify(r.body).includes('internal detail')); assert.ok(!r.body.rows); failure=''
  reviewAccess={...access,viewerId:other}; assert.equal((await invoke()).code,503)
  reviewAccess={...access,role:'auditor',platform:false}; assert.equal((await invoke()).code,503)
  reviewAccess=access; invalid=true; assert.equal((await invoke()).code,503); invalid=false
  const empty={access,rows:[],next:null}; assert.equal(helpers.mergeAuditPages(helpers.readAuditSource(empty,'report',actor,null),helpers.readAuditSource(empty,'review',actor,null),helpers.readAuditSource(empty,'mail',actor,null),helpers.initialAuditCursor).next,null)
  assert.throws(()=>helpers.readAuditSource({...empty, next:{at:t(1),id:id(1)}},'report',actor,null))
  assert.throws(()=>helpers.readAuditSource({...empty, rows:[report(1),report(2)]},'report',actor,null))
  assert.throws(()=>helpers.readAuditSource({...empty, rows:[report(1)]},'report',actor,{at:t(1),id:id(1)}))
  assert.ok(reportUuid(id(1)))
  const ui=read('components/admin/admin-audit.tsx'), page=read('pages/admin/index.tsx')
  compile('components/admin/admin-audit.tsx'); compile('pages/admin/index.tsx')
  assert.ok(!ui.slice(ui.indexOf('export function AuditPreview'),ui.indexOf('export default function AdminAudit')).includes('marketplaceRequest('))
  assert.match(page, /view === 'audit' && <AuditPreview\/>/); assert.match(page, /view === 'audit' && access.audit && <AdminAudit/)
  assert.ok(!page.includes('auditOnly/>')); assert.match(ui,/row.source.*row.id/)
  console.log('PASS unified read-only audit: precise order, independent cursors, 89 unique records, permission/response binding and static preview (not browser)')
}
main().catch(e=>{console.error(e);process.exitCode=1})
