const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const ts = require(process.env.UU_TEST_TYPESCRIPT || 'typescript')
const root = path.resolve(__dirname, '..')
const cache = new Map()
function load(name) {
  if (cache.has(name)) return cache.get(name)
  const filename = path.join(root, 'lib/server', name + '.ts')
  const out = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, reportDiagnostics: true })
  assert.equal(out.diagnostics.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0)
  const m = new Module(filename, module); m.filename = filename; m.paths = Module._nodeModulePaths(path.dirname(filename))
  const req = m.require.bind(m)
  m.require = name => /^\.\/content-safety-[a-z-]+$/.test(name) ? load(name.slice(2)) : req(name)
  m._compile(out.outputText, filename); cache.set(name, m.exports); return m.exports
}
const { digestContent, evaluate } = load('content-safety-decision')
const { inspectPlatformText } = load('content-safety-platform-rules')
const { inspectPublicText } = load('content-safety-public-text')
const identity = { ownerId: 'synthetic-owner', subjectId: 'synthetic-subject', surface: 'listing_text' }
const cats = ['harassment','harassment/threatening','hate','hate/threatening','illicit','illicit/violent','self-harm','self-harm/intent','self-harm/instructions','sexual','sexual/minors','violence','violence/graphic']
const make = (flagged = false) => ({ model: 'omni-moderation-2024-09-26', results: [{ flagged, categories: Object.fromEntries(cats.map(k=>[k,false])), category_scores: Object.fromEntries(cats.map(k=>[k,0])), category_applied_input_types: Object.fromEntries(cats.map(k=>[k,['text']])) }] })
let calls = 0, count = 0
const options = (body = make(), status = 200) => ({ now: () => 1000, apiKey: 'synthetic-key', fetcher: async (url, init) => { calls++; assert.equal(url,'https://api.openai.com/v1/moderations'); assert.equal(init.redirect,'error'); return new Response(JSON.stringify(body), { status }) } })
const check = (name, actual, expected) => { assert.deepEqual(actual, expected, name); count++; console.log('PASS '+name) }
const bound = (text, id = identity) => ({ ...id, digest: digestContent(Buffer.from(text)) })
async function main() {
  for (const [text, code] of [['firearm for sale','weapons'],['电子烟','nicotine'],['cannabis','controlled_drugs'],['WHISKY','alcohol'],['处方药','prescription'],['adult sex toy','adult_goods'],['高仿','counterfeit_or_stolen'],['fake passport','fraud'],['ｖａｐｅ','nicotine'],['v\u200bape','nicotine'],['cocaïne','controlled_drugs']]) {
    const r = inspectPlatformText(bound(text), text, 1000)
    check('rule signal '+code, r.signals.includes(code) && r.evidence.status === 'review', true)
  }
  for (const text of ['blue camera', 'ginger tea', 'wine glass', 'vaporizer cleaning cloth']) {
    const r = inspectPlatformText(bound(text), text, 1000)
    // A wine glass is a contextual review signal, never an automatic rejection.
    check('not automatic rejection: '+text, r.evidence.status === 'reject', false)
  }
  check('normal text rule clear', inspectPlatformText(bound('blue camera'), 'blue camera', 1000).evidence.status, 'allow')
  check('wrong exact digest', inspectPlatformText(bound('blue camera'), 'blue camera!', 1000).evidence.status, 'unavailable')
  check('rule does not authorize private content', inspectPlatformText(bound('hello',{...identity,surface:'private_message'}),'hello',1000).evidence.status,'unavailable')
  check('reserved identity review', inspectPlatformText(bound('UU Support',{...identity,surface:'profile_text'}),'UU Support',1000).evidence.status,'review')
  let n = calls
  let r = await inspectPublicText(identity, 'vape for sale', options())
  check('rule signal holds candidate',r.decision.status,'review'); check('rule hold no provider transfer',calls,n)
  r = await inspectPublicText(identity,'blue camera',options())
  check('combined text candidate clear',r.decision.status,'allow'); check('both checks present',r.evidence.map(e=>e.check),['platform_rules','harmful_content'])
  check('changed content cannot reuse',evaluate(bound('different camera'),r.evidence,1000).status,'review')
  check('other owner cannot reuse',evaluate({...r.subject,ownerId:'other'},r.evidence,1000).status,'review')
  check('other object cannot reuse',evaluate({...r.subject,subjectId:'other'},r.evidence,1000).status,'review')
  check('expired cannot reuse',evaluate(r.subject,r.evidence,1000000).status,'review')
  r = await inspectPublicText(identity,'blue camera',options(make(true))); check('provider risk holds',r.decision.status,'review')
  r = await inspectPublicText(identity,'blue camera',options({},429)); check('provider outage holds',r.decision.status,'review')
  r = await inspectPublicText({...identity,surface:'review_text'},'Seller offered counterfeit goods',options()); check('buyer complaint not blocked by item rules',r.decision.status,'allow'); check('review only harmful content evidence',r.evidence.map(e=>e.check),['harmful_content'])
  r = await inspectPublicText({...identity,surface:'review_reply'},'Thank you for your feedback',options());check('reply scope',r.decision.status,'allow')
  n = calls; r = await inspectPublicText({...identity,surface:'private_message'},'private text',options()); check('private content denied',r.decision.status,'review'); check('private content never transferred',calls,n)
  r = await inspectPublicText({...identity,surface:'listing_image'},'image',options());check('image not text-authorized',r.decision.status,'review');check('image never transferred by text flow',calls,n)
  r = await inspectPublicText(identity,' ',options()); check('blank stays unresolved',r.decision.status,'review');check('blank not sent',calls,n)
  r = await inspectPublicText(identity,'x'.repeat(32769),options());check('oversize stays unresolved',r.decision.status,'review');check('oversize not sent',calls,n)
  console.log(`PASS ${count} public text policy and composition assertions; mock transport only; no publication gate`)
}
main().catch(e=>{console.error(e);process.exitCode=1})
