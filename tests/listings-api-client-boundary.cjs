const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')

const listings = fs.readFileSync('lib/listings-api.ts', 'utf8')
const favorites = fs.readFileSync('lib/favorites-api.ts', 'utf8')

for (const source of [listings, favorites]) {
  assert.doesNotMatch(source, /@\/lib\/server\//)
  assert.doesNotMatch(source, /createSupabaseListingsRepository/)
  assert.doesNotMatch(source, /MarketplaceContext/)
}

const emitted = ts.transpileModule(listings, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText
assert.doesNotMatch(emitted, /supabase-listings-repository/)
assert.doesNotMatch(emitted, /content-safety-review-write/)
assert.doesNotMatch(emitted, /node:crypto/)

for (const file of [
  'pages/api/listings/[[...segments]].ts',
  'pages/listings/[id].tsx',
  'pages/listings/[id]/edit.tsx',
  'pages/listings/index.tsx',
  'pages/profile/listings.tsx',
]) {
  const source = fs.readFileSync(file, 'utf8')
  assert.match(source, /createSupabaseListingsRepository/)
}

console.log(
  'PASS browser Listing/Favorites transports contain no server Repository import; API and SSR readers use the request-scoped Repository directly'
)
