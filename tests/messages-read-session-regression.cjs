const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const ts = require('typescript')
const source = fs.readFileSync(path.resolve(__dirname,'../components/home/messages.tsx'),'utf8')
const start = source.indexOf('  const acknowledged = useRef<Record<string, number>>({})')
const end = source.indexOf('  const select = (conversation: Conversation)',start)
assert.ok(start >= 0 && end > start)
const part = source.slice(start,end)
const compiled = ts.transpileModule(part, {compilerOptions:{target:ts.ScriptTarget.ES2020},reportDiagnostics:true})
assert.equal(compiled.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0)
const build = new Function('scope', 'with(scope) {\n'+compiled.outputText+'\nreturn {markRendered, acknowledged, pendingRead, reading};\n}')
const ref = current => ({current})
function fixture() {
  const requests=[], effects=[], refreshes=[], errors=[], refs=[]
  let index=0
  const scope={userId:'fixture-user',selectedId:'fixture-conversation',chatActive:true,active:'buying',
    useRef(value){const i=index++;return refs[i]||(refs[i]=ref(value))},
    useEffect(fn){effects.push(fn)},useCallback:fn=>fn,
    accountGeneration:ref(1), account:ref('fixture-user'),mounted:ref(true),sessionOpen:ref(true),
    realtimeView:ref({selectedId:'fixture-conversation',chatActive:true,active:'buying'}),
    document:{visibilityState:'visible'},refreshJobs:ref({dirty:role=>refreshes.push(role)}),
    setHistoryError:e=>errors.push(e),readConversation:(id,sequence)=>new Promise((resolve,reject)=>requests.push({id,sequence,resolve,reject})),
  }
  const render=()=>{index=0;effects.length=0;return build(scope)}
  const reset=()=>effects.forEach(fn=>fn())
  return {scope,requests,refreshes,errors,render,reset}
}
const tick=()=>new Promise(resolve=>setImmediate(resolve))
async function main(){
  const f=fixture();const a=f.render();f.reset();a.markRendered(9)
  assert.equal(f.requests.length,1)
  // Simulate account transition away and return to same account before old receipt arrives.
  f.scope.accountGeneration.current=3
  const b=f.render();f.reset();b.markRendered(10)
  assert.equal(f.requests.length,2)
  f.requests[0].resolve({lastReadSequence:9});await tick()
  assert.equal(b.acknowledged.current['fixture-conversation'],undefined,'old receipt changed new session')
  assert.equal(b.reading.current.has('fixture-conversation'),true,'old finally removed new lock')
  assert.deepEqual(f.refreshes,[])
  a.markRendered(99);assert.equal(f.requests.length,2,'stale callback must not send')
  b.markRendered(11);assert.equal(f.requests.length,2,'current read must remain serialized')
  f.requests[1].resolve({lastReadSequence:10});await tick();assert.equal(f.requests.length,3)
  assert.equal(f.requests[2].sequence,11);f.requests[2].resolve({lastReadSequence:11});await tick()
  assert.equal(b.acknowledged.current['fixture-conversation'],11);assert.equal(b.reading.current.size,0)
  assert.deepEqual(f.refreshes,['buying','buying'])
  f.scope.realtimeView.current.selectedId='other';b.markRendered(12);assert.equal(f.requests.length,3)
  f.scope.realtimeView.current.selectedId='fixture-conversation';f.scope.document.visibilityState='hidden';b.markRendered(12);assert.equal(f.requests.length,3)
  f.scope.document.visibilityState='visible';b.markRendered(12);assert.equal(f.requests.length,4)
  f.scope.sessionOpen.current=false;f.requests[3].resolve({lastReadSequence:12});await tick()
  assert.equal(b.acknowledged.current['fixture-conversation'],11);assert.equal(f.refreshes.length,2)
  assert.deepEqual(f.errors,[])
  const g=fixture();const c=g.render();g.reset();c.markRendered(2);g.requests[0].reject(Error('network'));await tick()
  assert.equal(g.errors.length,1);assert.equal(c.reading.current.size,0)
  c.markRendered(2);assert.equal(g.requests.length,2);g.requests[1].resolve({lastReadSequence:2});await tick()
  assert.equal(c.acknowledged.current['fixture-conversation'],2)
  console.log('PASS extracted actual Messages read callback: stale receipt, lock isolation, old render, coalescing, hidden/changed view, logout, network retry (mock lifecycle)')
}
main().catch(e=>{console.error(e);process.exitCode=1})
