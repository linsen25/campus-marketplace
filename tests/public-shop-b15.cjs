// Real server projection and HTTP handler with a controlled Supabase transport.
const fs = require('fs'),
  path = require('path'),
  ts = require('typescript'),
  assert = require('assert/strict')
const id = '11111111-1111-4111-8111-111111111111',
  image = '22222222-2222-4222-8222-222222222222'
const shop = {
  id,
  sellerProfileId: id,
  username: 'real_seller',
  shopName: 'Real Shop',
  category: 'Electronics',
  description: 'Actual profile',
  about: null,
  tags: [],
  badgeTier: 'plus',
  imageUrl: '/api/listing-media/' + image,
}
const listing = {
  id,
  listingChannel: 'shop',
  title: 'Camera',
  description: 'Public description',
  price: 4500,
  currency: 'CAD',
  category: 'Electronics',
  subcategory: 'Cameras',
  condition: 'good',
  preferredPaymentMode: 'external',
  preferredFulfillment: 'ON_CAMPUS',
  meetingArea: null,
  meetingLocation: { label: 'Campus' },
  meetingLocationDetail: null,
  preferredDeliveryMethod: null,
  preferredDeliveryArea: null,
  estimatedDeliveryFeeCents: 0,
  status: 'available',
  seller: { id, displayName: 'real_seller' },
  shop: { id, username: 'real_seller', shopName: 'Real Shop' },
  photoUrls: ['/api/listing-media/' + image],
  createdAt: '2026-10-19T00:00Z',
  updatedAt: '2026-10-19T00:00Z',
  publishedAt: '2026-10-19T00:00Z',
}
const page = { page: 1, hasNextPage: false, refreshAfterMs: 1000 }
let result,
  error,
  calls = [],
  options,
  authMode = 'verified',
  cookieScope = []
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:1'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'uu-offline-shop-fixture-key'
global.fetch = async () => {
  throw Error('Network forbidden')
}
const cache = new Map()
function load(file) {
  const full = path.resolve(file)
  if (cache.has(full)) return cache.get(full).exports
  const module = { exports: {} }
  cache.set(full, module)
  const code = ts.transpileModule(fs.readFileSync(full, 'utf8'), {
    compilerOptions: { module: 1, target: 7, jsx: 4, esModuleInterop: true },
  }).outputText
  new Function('require', 'module', 'exports', code)(
    (name) => {
      if (name === '@supabase/ssr')
        return {
          parseCookieHeader: (header) => header.split(';').filter(Boolean).map(part => {
            const [name, ...value] = part.trim().split('=')
            return { name, value: value.join('=') }
          }),
          serializeCookieHeader: () => { throw Error('Unexpected cookie write') },
          createServerClient: (url, key, opts) => {
            options = opts
            assert.equal(url, 'http://127.0.0.1:1')
            assert.equal(key, 'uu-offline-shop-fixture-key')
            cookieScope = opts.cookies.getAll()
            return client
          },
        }
      // This contract exercises SSR data loading, not React rendering.
      if (name === 'react/jsx-runtime') return {
        jsx: () => { throw Error('Unexpected render') },
        jsxs: () => { throw Error('Unexpected render') },
      }
      if (name === 'next/head') return () => null
      if (name === '@/components/shops/shop-page')
        return { ShopPage: () => null }
      if (name.startsWith('@/')) return load(name.slice(2) + '.ts')
      return require(name)
    },
    module,
    module.exports
  )
  return module.exports
}
const client = {
  auth: { getUser: async () => ({
    data: { user: authMode === 'anonymous' ? null : {
      id, role: 'authenticated', email: authMode === 'admin' ? 'operator@admin.uu.invalid' : 'fixture@example.invalid',
      email_confirmed_at: authMode === 'unverified' ? null : '2026-10-19T00:00Z',
    } }, error: null,
  }) },
  from(table) {
    assert.equal(table, 'profiles')
    return { select(fields) {
      assert.equal(fields, 'id,display_name')
      return { eq(column, value) {
        assert.equal(column, 'id'); assert.equal(value, id)
        return { single: async () => ({ data: { id, display_name: 'Fixture' }, error: null }) }
      } }
    } }
  },
  rpc: async (name, args) => {
    assert.equal(authMode, 'verified', 'Unauthorized transport invocation')
    calls.push({ name, args })
    return { data: result, error }
  },
}
const source = load('lib/server/public-shop.ts'),
  handler = load('pages/api/public-shops/[[...segments]].ts').default
async function request(query = {}, method = 'GET') {
  const headers = {}
  const res = {
    setHeader: (k, v) => (headers[k] = v),
    status(n) {
      this.code = n
      return this
    },
    json(v) {
      this.body = v
      return this
    },
  }
  await handler(
    { query, method, headers: { cookie: 'uu-shop-session=synthetic; uu-admin-auth-v1=must-not-cross' } },
    res
  )
  assert.match(headers['Cache-Control'], /no-store/)
  return res
}
async function main() {
  result = {
    shops: [{ ...shop, email: 'must-not-leak', trialClaimed: true }],
    ...page,
  }
  assert.deepEqual(await source.getPublicShops(client), { shops: [shop], ...page })
  assert.equal(calls[0].name, 'marketplace_public_shops')
  assert.deepEqual(calls[0].args, { p_query: {} })
  result = { shops: [shop], page: 3, hasNextPage: true, refreshAfterMs: 999999 }
  assert.deepEqual(await source.getPublicShops(client, { page: 3, pageSize: 15 }), {
    shops: [shop], page: 3, hasNextPage: true, refreshAfterMs: 30000,
  })
  assert.deepEqual(calls.at(-1).args, { p_query: { page: 3, pageSize: 15 } })
  for (const [mode, status] of [['anonymous', 401], ['unverified', 403], ['admin', 403]]) {
    authMode = mode
    const before = calls.length
    await assert.rejects(source.getPublicShops(client), e => e.status === status)
    assert.equal((await request()).code, status)
    assert.equal(calls.length, before)
  }
  authMode = 'verified'
  result = {
    state: 'available',
    shop: { ...shop, privateSetting: 'secret' },
    listings: [
      { ...listing, storage_bucket: 'private', expectedImageCount: 6 },
    ],
    ...page,
  }
  const detail = await source.getPublicShop(client, 'real_seller')
  assert.equal(detail.state, 'available')
  assert.deepEqual(detail.listings, [listing])
  assert.deepEqual(detail.shop, shop)
  const products = await source.getPublicShopProducts(client, { username: 'real_seller', page: 1 })
  assert.deepEqual(products.listings, [listing])
  assert.equal(calls.at(-1).name, 'marketplace_public_shop_products')
  assert(!JSON.stringify(detail).includes('privateSetting'))
  assert(!JSON.stringify(detail).includes('storage_bucket'))
  for (const state of ['unavailable', 'not_found']) {
    result = { state, shop, listings: [listing] }
    assert.deepEqual(await source.getPublicShop(client, 'real_seller'), { state })
    assert.deepEqual(await source.getPublicShopListing(client, id), { state })
  }
  const n = calls.length
  assert.deepEqual(await source.getPublicShop(client, '../private'), {
    state: 'not_found',
  })
  assert.deepEqual(await source.getPublicShop(client, 'x'.repeat(21)), {
    state: 'not_found',
  })
  assert.equal(calls.length, n)
  result = { state: 'available', listing, refreshAfterMs: 1000 }
  assert.equal((await source.getPublicShopListing(client, id)).listing.id, id)
  result = {
    state: 'available',
    listing: {
      ...listing,
      photoUrls: ['https://storage.invalid/private-path'],
    },
    refreshAfterMs: 1000,
  }
  await assert.rejects(source.getPublicShopListing(client, id), (e) => e.status === 503)
  result = { shops: [], ...page }
  let r = await request()
  assert.equal(r.code, 200)
  assert.deepEqual(r.body.shops, [])
  assert.deepEqual(cookieScope, [{ name: 'uu-shop-session', value: 'synthetic' }])
  assert.equal(options.cookieOptions.httpOnly, true)
  assert.equal(options.cookieOptions.sameSite, 'lax')
  assert.equal(options.cookieOptions.path, '/')
  assert.equal((await request({ segments: ['one', 'two'] })).code, 404)
  assert.equal((await request({ kind: 'wrong' })).code, 400)
  assert.equal((await request({ kind: 'listing', q: '{}' })).code, 400)
  assert.equal((await request({}, 'POST')).code, 405)
  assert.equal((await request({ q: '{' })).code, 400)
  assert.equal((await request({ q: ['{}', '{}'] })).code, 400)
  assert.equal((await request({ owner: id })).code, 400)
  error = { code: 'XX000', message: 'private diagnostic' }
  r = await request()
  assert.equal(r.code, 503)
  assert(!JSON.stringify(r.body).includes('private diagnostic'))
  error = { code: '23514' }
  assert.equal((await request()).code, 400)
  error = null
  const route = load('pages/shop/[username].tsx')
  const headers = {}
  const res = { setHeader: (k, v) => (headers[k] = v) }
  const req = { headers: { cookie: 'uu-shop-session=synthetic; uu-admin-auth-v1=must-not-cross' } }
  const ssr = (username) => route.getServerSideProps({
    params: { username }, req, res, resolvedUrl: '/shop/' + username,
  })
  for (const mode of ['anonymous', 'unverified', 'admin']) {
    authMode = mode
    const before = calls.length
    assert.deepEqual(await ssr('real_seller'), {
      redirect: { destination: '/?auth=signin&next=%2Fshop%2Freal_seller', permanent: false },
    })
    assert.equal(calls.length, before)
  }
  authMode = 'verified'
  result = { state: 'unavailable' }
  assert.deepEqual(
    await ssr('real_seller'),
    { props: { __uuMarketplaceActor: id, message: 'This shop is temporarily unavailable.' } }
  )
  result = { state: 'not_found' }
  assert.deepEqual(
    await ssr('real_seller'),
    { notFound: true }
  )
  result = { state: 'available', shop, listings: [listing], ...page }
  assert.equal(
    (
      await ssr('REAL_SELLER')
    ).redirect.destination,
    '/listings?shop=real_seller'
  )
  const loaded = await ssr('real_seller')
  assert.equal(loaded.redirect.destination, '/listings?shop=real_seller')
  error = { code: 'XX000' }
  assert.equal(
    (
      await ssr('real_seller')
    ).props.message,
    'Shop unavailable. Please retry.'
  )
  assert.equal(res.statusCode, 503)
  console.log(
    'PASS B15 verified Shop API/SSR: anonymous/unverified/admin denied, cookie isolation, whitelist, paging, unavailable/not-found/error, canonical username, bounded transport and no Demo/private fallback'
  )
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
