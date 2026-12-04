const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const root = path.resolve(process.argv[2] || process.cwd())
const before = process.argv.includes('--before')
const beforePrivateMedia = process.argv.includes('--before-private-media')
const synthetic = process.argv.includes('--synthetic-default')
const origin = 'https://market.test'
const context = vm.createContext({
  module: { exports: {} },
  process: { env: { NODE_ENV: 'production' } },
  self: { origin, location: { origin } },
  URL,
})
let defaults
if (synthetic) {
  defaults = [{ urlPattern: ({ url }) => url.origin === origin, handler: 'NetworkFirst' }]
} else {
  const file = require.resolve('next-pwa/cache', { paths: [root] })
  vm.runInContext(fs.readFileSync(file, 'utf8'), context, { filename: 'installed-next-pwa-cache.js' })
  defaults = context.module.exports
  assert(Array.isArray(defaults) && defaults.length, 'installed default runtime rules missing')
}
context.module = { exports: {} }
context.require = name => {
  if (name === 'next-compose-plugins') return (_, config) => config
  if (name === 'next-pwa/cache') return defaults
  if (name === 'next-pwa' || name === '@next/bundle-analyzer') return () => ({})
  throw Error('Unexpected config dependency: ' + name)
}
vm.runInContext(fs.readFileSync(path.join(root, 'next.config.js'), 'utf8'), context, { filename: 'next.config.js' })
const { pwa } = context.module.exports
assert.equal(pwa.disable, false)
const rules = pwa.runtimeCaching
const matcher = (rule, url, method) => (rule.method || 'GET') === method && (
  typeof rule.urlPattern === 'function' ? rule.urlPattern({ url, request: { method, destination: '' }, sameOrigin: url.origin === origin }) :
  rule.urlPattern.test(url.href)
)
const first = (url, method = 'GET') => rules.find(rule => matcher(rule, new URL(url, origin), method))
const paths = ['/api/favorites', '/api/favorites/shop-products', '/api/interac/settings', '/api/notification-preferences', '/api/reviews?subjectType=shop', '/api/reviews/photos/photo?reviewId=review', '/api/reviews/summary', '/api/listing-imports', '/api/public-seller/id', '/api/shop/report-moderation?status=pending', '/api/profile/account', '/api/notifications', '/api/messages/realtime-session', '/api/listings', '/api/future-live-endpoint', '/seller/id', '/_next/data/build/seller/id.json', '/moderation/shop-reports', '/_next/data/build/moderation/shop-reports.json']
const gaps = paths.filter(url => first(url)?.handler !== 'NetworkOnly')
const storageOrigin = 'https://storage.example.test'
const privateMedia = ['chat-images', 'order-snapshot-media'].flatMap(bucket =>
  ['sign', 'authenticated'].map(mode => `${storageOrigin}/storage/v1/object/${mode}/${bucket}/example/photo.jpg?token=synthetic`)
)
if (beforePrivateMedia) {
  assert(privateMedia.slice(0, 2).every(url => first(url)?.handler === 'NetworkOnly'), 'Expected existing chat protection')
  assert(privateMedia.slice(2).some(url => first(url)?.handler !== 'NetworkOnly'), 'Prior private order media gap not reproduced; inspect installed rules rather than patching')
  console.log('PASS reproduced old order snapshot media route gap (' + (synthetic ? 'synthetic fallback' : 'installed cache rules') + ')')
} else if (before) {
  assert(gaps.includes('/api/favorites') && gaps.includes('/api/interac/settings'), 'Expected prior routing gap absent; inspect dependency/config rather than assuming')
  console.log('PASS prior config reproduces missing NetworkOnly protection for ' + gaps.length + ' representative paths (' + (synthetic ? 'synthetic fallback' : 'installed cache rules') + ')')
} else {
  assert.deepEqual(gaps, [], 'Every live data route must resolve to NetworkOnly')
  for (const url of privateMedia) {
    assert.equal(first(url)?.handler, 'NetworkOnly', url)
    assert.equal(first(url)?.options?.fetchOptions?.cache, 'no-store', url)
  }
  for (const bucket of ['listing-images','listing-images-private','profile-avatars','shop-logos','review-photos']) {
    for (const mode of ['public','sign','authenticated']) {
      const rule = first(`${storageOrigin}/storage/v1/object/${mode}/${bucket}/photo.jpg`)
      assert.equal(rule?.handler, 'NetworkOnly')
      assert.equal(rule?.options?.fetchOptions?.cache, 'no-store')
    }
  }
  assert.notEqual(first(`${storageOrigin}/storage/v1/object/sign/order-snapshot-media-other/photo.jpg`)?.handler, 'NetworkOnly')
  console.log('PASS private chat/order snapshot routes bypass service-worker and HTTP cache; marketplace media bypasses cache (routing contract only)')
  assert.equal(first('/api/order-domain/x/handoff', 'POST')?.handler, 'NetworkOnly')
  assert.equal(first('https://js.stripe.com/v3/')?.handler, 'NetworkOnly')
  assert.notEqual(first('https://other.test/api/favorites')?.handler, 'NetworkOnly')
  assert(defaults.includes(first('/static/logo.svg')), 'static asset fallback should remain unchanged')
  assert(defaults.includes(first('/seller-example')), 'unrelated route should not be captured')
  console.log('PASS live GET routes, SSR data, existing order-domain POST, external-origin and static-cache boundaries (' + (synthetic ? 'synthetic fallback' : 'installed cache rules') + ')')
}
