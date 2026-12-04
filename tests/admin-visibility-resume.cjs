const fs=require('node:fs'),assert=require('node:assert/strict'),ts=require('typescript');
const source=fs.readFileSync('pages/admin/index.tsx','utf8').replace(/\r\n/g,'\n');
const start=source.indexOf('  useEffect(() => {\n    let active = true\n    let version = 0');
const stop=source.indexOf('  const signOut = async () => {',start);
assert.ok(start>=0&&stop>start);
const whole=ts.transpileModule(source,{fileName:'index.tsx',compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},reportDiagnostics:true});assert.deepEqual(whole.diagnostics,[]);
const effect=source.slice(start,stop);
const js=ts.transpileModule(effect,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},reportDiagnostics:true});assert.deepEqual(js.diagnostics,[]);
assert.ok(!effect.includes('refresh()'));assert.ok(!effect.includes('clear(); setCheckingSession(true)'));
assert.ok(source.includes('if (!actor || sessionEnded)'));assert.ok(!source.includes('marketplaceRequest, checkingSession, sessionEnded'));
assert.ok(source.includes('node.inert = checkingSession'));assert.ok(source.includes("style={concealingSession ? {visibility:'hidden',opacity:0} : undefined}"));assert.ok(!source.includes("style={checkingSession ? {visibility:'hidden'"));assert.ok(source.includes('aria-hidden={concealingSession || undefined}'));assert.ok(source.includes('aria-busy={checkingSession || undefined}'));assert.ok(source.includes('{concealingSession && <span role="status"')); assert.ok(source.includes('const access = !sessionEnded && overview'));
// Keep navigation painted while the unchanged session contract holds it inert.
const liveNav=source.split('  return <AdminReadCacheContext.Provider value={cache}><div className={styles.shell}>')[1].split('</nav>')[0];
assert.ok(liveNav.includes('<nav aria-label="Admin navigation" ref={node => { if (node) node.inert = checkingSession }}>'));
assert.ok(liveNav.includes('disabled={busy} className={styles.navItem}'));
assert.ok(!liveNav.includes('disabled={busy || checkingSession}'));
const liveHeader=source.split('  return <AdminReadCacheContext.Provider value={cache}><div className={styles.shell}>')[1].split('</header>')[0].split('<header className={styles.header}>')[1];
assert.ok(liveHeader.includes('ref={node => { if (node) node.inert = checkingSession }}><ShiningButton'));
assert.ok(liveHeader.includes('disabled={busy || signingOut || loading}'));
assert.ok(!liveHeader.includes('disabled={busy || signingOut || checkingSession || loading}'));
assert.ok(liveHeader.includes('onClick={()=>{if(!checkingSession)refresh()}}'));
for(const checkingSession of [true,false]){
 let calls=0;new Function('checkingSession','refresh','return '+liveHeader.match(/onClick=\{(\(\)=>\{if\(!checkingSession\)refresh\(\)\})\}/)[1])(checkingSession,()=>calls++)();
 assert.equal(calls,checkingSession?0:1);
}
console.log('PASS refresh painted state and click guard; existing inert session gate preserved');
const css=fs.readFileSync('components/admin/admin-console.module.css','utf8');
assert.ok(css.includes('.shell button:disabled { opacity:.5; cursor:not-allowed; }'));
const guard=source.match(/  const switchView = .*$/m)[0];
const guardJs=ts.transpileModule(guard+'\nreturn switchView;',{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
for(const [busy,checkingSession,destination,allowed] of [[false,true,'reports',false],[true,false,'reports',false],[false,false,'overview',false],[false,false,'reports',true]]){
 const calls=[];const fn=new Function('view','busy','checkingSession','clearView','setContactRecipient','setView','setStack',guardJs)('overview',busy,checkingSession,()=>calls.push('clear'),()=>calls.push('recipient'),v=>calls.push(v),()=>calls.push('stack'));
 fn(destination);assert.deepEqual(calls,allowed?['clear','recipient','reports','stack']:[]);
}
console.log('PASS sidebar static inert contract and actual navigation guard (four cases; no real browser)');
const access={viewerId:'actor',role:'administrator',reports:true,audit:true,platform:true};
const identity={actor:'actor',username:'tester'};
const key=a=>JSON.stringify([a.viewerId,a.role,a.reports,a.audit,a.platform]);
function target(){const handlers=new Map();return {addEventListener:(n,f)=>handlers.set(n,f),removeEventListener:(n,f)=>{if(handlers.get(n)===f)handlers.delete(n)},fire:(n,e={})=>handlers.get(n)?.(e),handlers};}
function harness(last={...access}){const window=target(),document=target();document.visibilityState='visible';const queue=[],calls=[];let clearing=0,checking=false,concealing=false,ended=false,disposed,cacheClears=0,now=1000,seq=0;const timers=new Map(),clock={now:()=>now};const schedule=(f,ms)=>{assert.equal(ms,8000);timers.set(++seq,f);return seq};const cancel=id=>timers.delete(id);const lastAccess={current:last};
 const transport=async(path,method)=>{calls.push([path,method]);assert.equal(method,'GET');assert.ok(queue.length,'unexpected request');return await queue.shift()(path)};
 const cache={clear:()=>cacheClears++};const clear=()=>clearing++;
 new Function('useEffect','actor','username','cache','clear','setSessionEnded','setCheckingSession','setConcealingSession','document','window','adminSessionTransport','lastAccess','adminAccessKey','Date','setTimeout','clearTimeout',js.outputText)(fn=>{disposed=fn()},'actor','tester',cache,clear,v=>ended=v,v=>checking=v,v=>concealing=v,document,window,transport,lastAccess,key,clock,schedule,cancel);
 const hide=()=>{document.visibilityState='hidden';document.fire('visibilitychange')},show=()=>{document.visibilityState='visible';document.fire('visibilitychange')};
 return {window,document,hide,show,queue,calls,lastAccess,timers,advance:ms=>{now+=ms},expire:()=>{for(const f of [...timers.values()])f()},dispose:()=>disposed(),get checking(){return checking},get concealing(){return concealing},get ended(){return ended},get clearing(){return clearing},get cacheClears(){return cacheClears}};
}
const settle=()=>new Promise(r=>setImmediate(r));const ok=h=>h.queue.push(()=>identity,()=>({access:{...access}}));
(async()=>{
 let h=harness();h.hide();assert.equal(h.checking,true);assert.equal(h.concealing,false);assert.equal(h.clearing,0);assert.equal(h.calls.length,0);ok(h);h.advance(2400);h.show();assert.equal(h.checking,true);assert.equal(h.concealing,false);await settle();assert.equal(h.checking,false);assert.equal(h.concealing,false);assert.equal(h.ended,false);assert.equal(h.clearing,0);assert.equal(h.calls.length,2);assert.equal(h.timers.size,0);console.log('PASS short tab switch: visible inert workspace, same identity/grants, no remount or conceal');
 h.hide();ok(h);h.show();await settle();assert.equal(h.clearing,0);assert.equal(h.calls.length,4);console.log('PASS repeated visibility changes');
 h=harness();h.hide();h.queue.push(()=>({...identity,actor:'other'}));h.show();await settle();assert.equal(h.ended,true);assert.equal(h.clearing,1);assert.equal(h.calls.length,1);console.log('PASS identity change fails closed');
 h=harness();h.hide();h.queue.push(()=>identity,()=>({access:{...access,platform:false}}));h.show();await settle();assert.equal(h.ended,true);assert.equal(h.clearing,1);console.log('PASS permission change fails closed');
 h=harness();h.hide();h.queue.push(()=>identity,()=>({access:{...access,audit:'true'}}));h.show();await settle();assert.equal(h.ended,true);console.log('PASS malformed grant receipt fails closed');
 for(const stage of [0,1]){h=harness();h.hide();if(stage)h.queue.push(()=>identity);h.queue.push(()=>{throw Error('denied')});h.show();await settle();assert.equal(h.ended,true);assert.equal(h.clearing,1)}console.log('PASS failed session or fresh overview fails closed');
 h=harness();let release;h.hide();h.queue.push(()=>new Promise(r=>release=r));h.show();h.hide();release(identity);await settle();assert.equal(h.calls.length,1);assert.equal(h.checking,true);assert.equal(h.ended,false);ok(h);h.show();await settle();assert.equal(h.checking,false);assert.equal(h.clearing,0);console.log('PASS stale response after hide ignored');
 h=harness();h.hide();h.queue.push(()=>identity,()=>new Promise(r=>release=r));h.show();await settle();h.window.fire('storage',{key:'uu-admin-session-ended'});release({access});await settle();assert.equal(h.ended,true);assert.equal(h.clearing,1);console.log('PASS cross-tab sign-out invalidates in-flight grant receipt');
 for(const [event,payload] of [['uu-admin-session-ended',{}],['pageshow',{persisted:true}]]){h=harness();h.window.fire(event,payload);assert.equal(h.ended,true);assert.equal(h.clearing,1)}console.log('PASS sign-out event and BFCache security preserved');
 h=harness(null);h.hide();assert.equal(h.concealing,true);ok(h);h.show();assert.equal(h.concealing,true);await settle();assert.equal(h.ended,false);assert.equal(h.lastAccess.current.viewerId,'actor');assert.equal(h.concealing,false);assert.equal(h.clearing,0);console.log('PASS first-load resume concealed until fresh scope');
 h=harness();h.hide();h.advance(60001);ok(h);h.show();assert.equal(h.concealing,true);assert.equal(h.checking,true);await settle();assert.equal(h.concealing,false);assert.equal(h.clearing,0);console.log('PASS long absence concealed until fresh grants');
 h=harness();ok(h);h.show();assert.equal(h.concealing,true);await settle();assert.equal(h.concealing,false);console.log('PASS unknown visibility transition concealed until verified');
 h=harness();h.hide();h.queue.push(()=>new Promise(r=>release=r));h.show();assert.equal(h.concealing,false);assert.equal(h.timers.size,1);h.expire();assert.equal(h.ended,true);assert.equal(h.clearing,1);assert.equal(h.timers.size,0);release(identity);await settle();assert.equal(h.calls.length,1);console.log('PASS stalled verification deadline fails closed; late response rejected');
 h=harness();h.hide();h.queue.push(()=>new Promise(r=>release=r));h.show();h.advance(59000);h.hide();assert.equal(h.timers.size,0);h.advance(2000);ok(h);h.show();assert.equal(h.concealing,true);release(identity);await settle();assert.equal(h.ended,false);assert.equal(h.clearing,0);assert.equal(h.concealing,false);console.log('PASS repeated interrupted resume cannot extend short absence window');
 h=harness();h.hide();h.queue.push(()=>new Promise(r=>release=r));h.show();h.dispose();release(identity);await settle();assert.equal(h.document.handlers.size,0);assert.equal(h.window.handlers.size,0);assert.equal(h.cacheClears,1);assert.equal(h.calls.length,1);assert.equal(h.timers.size,0);console.log('PASS cleanup rejects late work');
 console.log('PASS actual visibility-effect mock transport + static mount/authorization contract (not real browser)');
})().catch(e=>{console.error(e);process.exitCode=1});
