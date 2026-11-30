const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const m = { exports: {} }
new Function('exports','module',ts.transpileModule(fs.readFileSync('lib/market-search.ts','utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText)(m.exports,m)
const {searchSuggestions,searchListings}=m.exports
const rows=[{id:'a',title:'History Reading Set',category:'Books',description:'for school'}, {id:'b',title:'French workbook',category:'Books',description:''}]
assert.deepEqual(searchSuggestions(rows,'f').filter(x=>x.kind==='listing').map(x=>x.id),['b'])
assert.equal(searchListings(rows,'for')[0].id,'a')
assert.equal(searchSuggestions([{id:'c',title:'中文书',category:'Books',description:''}],'中文')[1].id,'c')
console.log('PASS: autocomplete excludes description-only matches; submitted search and Unicode preserved')
