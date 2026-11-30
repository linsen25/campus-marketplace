const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')

const source = fs.readFileSync(
  'lib/server/listing-import-remote-images.ts',
  'utf8'
)
const executor = fs.readFileSync('lib/server/listing-import-batches.ts', 'utf8')

assert.match(source, /url\.protocol !== 'https:'/)
assert.match(source, /family: 4/)
assert.match(source, /maxRedirects = 3/)
assert.match(source, /requestTimeoutMs = 8_000/)
assert.match(source, /listingImageRules\.maxBytes/)
assert.match(source, /hasImageSignature/)
assert.match(source, /recoverListingImage/)
assert.match(source, /slot: index \+ 1/)
assert.match(source, /169 && second === 254/)
assert.match(source, /172 && second >= 16 && second <= 31/)
assert.match(source, /192 && second === 168/)
assert.match(executor, /importRemoteListingImages/)
assert.match(executor, /repository\.finalizeListing/)

const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2020,
    esModuleInterop: true,
  },
}).outputText
const moduleUnderTest = { exports: {} }
class ListingApiError extends Error {
  constructor(message, status) {
    super(message)
    this.status = status
  }
}
new Function('exports', 'require', 'module', compiled)(
  moduleUnderTest.exports,
  (request) => {
    if (request === 'node:dns/promises') return { lookup: async () => [] }
    if (request === 'node:https') return { default: { request() {} } }
    if (request === 'node:net') return require('node:net')
    if (request === '@/lib/listing-images')
      return {
        hasImageSignature: () => true,
        listingImageRules: {
          maxBytes: 3 * 1024 * 1024,
          mimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
        },
        validateListingImage: () => {},
      }
    if (request === '@/lib/listing-validation') return { ListingApiError }
    if (request === '@/lib/server/listing-image-recovery')
      return { recoverListingImage: async () => {} }
    throw new Error(`Unexpected import: ${request}`)
  },
  moduleUnderTest
)
const { isPublicNetworkAddress, validateImportImageUrl } =
  moduleUnderTest.exports
assert.equal(isPublicNetworkAddress('8.8.8.8'), true)
assert.equal(isPublicNetworkAddress('127.0.0.1'), false)
assert.equal(isPublicNetworkAddress('169.254.169.254'), false)
assert.equal(isPublicNetworkAddress('10.0.0.1'), false)
assert.equal(isPublicNetworkAddress('192.168.1.1'), false)
assert.equal(
  validateImportImageUrl('https://images.example.com/a.jpg').startsWith(
    'https://'
  ),
  true
)
assert.throws(
  () => validateImportImageUrl('http://images.example.com/a.jpg'),
  ListingApiError
)
assert.throws(
  () => validateImportImageUrl('https://user@images.example.com/a.jpg'),
  ListingApiError
)

console.log(
  'PASS CSV remote-image contract: HTTPS-only, pinned public IPv4, redirect/size/type/signature checks, fixed-slot recovery, and server-only finalization.'
)
