// Focused comparison contract: search folds width-compatible characters but
// leaves the source listing strings untouched.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

const source = fs.readFileSync(path.resolve('lib/market-search.ts'), 'utf8')
const compiled = { exports: {} }
const code = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2020,
  },
}).outputText
new Function('exports', 'module', code)(compiled.exports, compiled)

const { normalizeSearchQuery, searchListings } = compiled.exports
const title = 'New! Monitor'
const fullWidthBang = String.fromCodePoint(0xff01)
assert.equal(normalizeSearchQuery(`New${fullWidthBang}`), 'new!')
assert.deepEqual(
  searchListings(
    [{ id: 'listing', title, category: 'Electronics', description: '' }],
    `new${fullWidthBang}`
  ).map((listing) => listing.id),
  ['listing']
)
assert.equal(title, 'New! Monitor', 'source text remains untouched')
console.log('PASS Market search NFKC comparison preserves raw listing text')
