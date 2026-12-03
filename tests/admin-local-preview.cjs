const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript')
const root = path.resolve(__dirname,'..'), read = p => fs.readFileSync(path.join(root,p),'utf8')
function compile(p) { const result=ts.transpileModule(read(p),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2019,jsx:ts.JsxEmit.ReactJSX},reportDiagnostics:true}); assert.equal(result.diagnostics.filter(x=>x.category===ts.DiagnosticCategory.Error).length,0,p); return result.outputText }
const moduleGuard={exports:{}}
vm.runInNewContext(compile('lib/server/admin-preview.ts'),{module:moduleGuard,exports:moduleGuard.exports})
const {allowAdminPreview}=moduleGuard.exports
for(const host of ['localhost:3000','127.0.0.1:3000','[::1]:3000']) for(const remote of ['127.0.0.1','::1','::ffff:127.0.0.1']) assert.equal(allowAdminPreview('development','1',host,remote),true)
for(const mode of ['production','test',undefined]) assert.equal(allowAdminPreview(mode,'1','localhost:3000','127.0.0.1'),false)
for(const host of ['example.com','localhost.example.com','192.168.1.10:3000',undefined]) assert.equal(allowAdminPreview('development','1',host,'127.0.0.1'),false)
for(const remote of ['192.168.1.2',undefined,'::ffff:192.168.1.2']) assert.equal(allowAdminPreview('development','1','localhost:3000',remote),false)
for(const value of [undefined,'0',['1'],'true']) assert.equal(allowAdminPreview('development',value,'localhost:3000','127.0.0.1'),false)
compile('pages/admin/index.tsx')
const page=read('pages/admin/index.tsx'), preview=page.slice(page.indexOf('function LocalAdminPreview()'),page.indexOf('function LiveAdminConsole('))
assert.ok(preview.includes('UI preview only'))
assert.ok(preview.includes("password === '123456'"))
for(const token of ['marketplaceRequest(', 'fetch(', 'localStorage', 'sessionStorage', 'document.cookie', 'useMarketplaceSession(', 'client.rpc(']) assert.ok(!preview.includes(token),token)
assert.match(page,/if \(!allowAdminPreview\([^\n]+\)\) return \{ notFound: true \}/)
assert.match(page,/process\.env\.NODE_ENV === 'development' && props\.gate === 'local-preview'/)
console.log('PASS local-only preview guard, login UI isolation, no admin API calls or persisted fake session (static/unit, not browser)')
