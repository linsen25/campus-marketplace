const assert=require('node:assert/strict'); const fs=require('node:fs'); const ts=require('typescript');
const read=p=>fs.readFileSync(p,'utf8');
const page=read('pages/admin/index.tsx'),mail=read('components/admin/admin-remediation-mail.tsx'),css=read('components/admin/admin-console.module.css');
for(const p of ['pages/admin/index.tsx','components/admin/admin-remediation-mail.tsx','components/admin/admin-filter-select.tsx','components/admin/admin-reviews.tsx']){
 const result=ts.transpileModule(read(p),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX},reportDiagnostics:true});assert.deepEqual(result.diagnostics,[],p);
}
assert.match(page,/ReportStatusCards totals=\{overview.reports\}/);
assert.match(page,/aria-pressed=\{status===value\}/);
assert.match(page,/aria-expanded=\{expandedCase === row.id\}/);
assert.match(page,/expandedCase === row.id &&/);
assert.match(page,/!reports.rows.length && <EmptyReports/);
assert.match(page,/stack.length>1\|\|next/);
assert.match(page,/receipt.reportId!==selected\|\|receipt.status!==decision/);
assert.match(page,/setStatus\(decision\)/);
assert.match(page,/reopenAfterDecision.current=null/);
assert.match(page,/ReportReviewComparison/);
assert.match(page,/expanded&&<AdminReviews key=\{reportId\} access=\{access\} reportId=\{reportId\}/);
assert.match(mail,/Preview correction email/);
assert.match(mail,/!preview\|\|!instruction.trim\(\)/);
assert.match(mail,/setPreview\(false\)/);
assert.match(mail,/delivery not confirmed/);
assert.match(css,/grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
const filter=read('components/admin/admin-filter-select.tsx');
assert.ok(!/\btextColor\s*=/.test(filter),'Unsupported GlideSelect TypeScript prop');
assert.match(css,/\.filterField\s*>\s*div\s*\{\s*--gs-text:\s*#252433\s*!important/);
console.log('PASS Reports static UI/receipt/preview contract (not browser or real email)');
