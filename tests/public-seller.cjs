// Offline verified-session privacy/query/SSR and public-origin qualification. No hosted data.
const fs = require('node:fs'),
  assert = require('node:assert/strict'),
  ts = require('typescript')
const React = require('react'),
  { renderToStaticMarkup } = require('react-dom/server')
const id = '12345678-1234-4234-8234-123456789abc'
let actor = {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    role: 'authenticated',
    email: 'actor@example.test',
    email_confirmed_at: '2026-10-01T00:00:00Z',
  },
  absent = false,
  avatarPath = null,
  profileUsername = 'SellerFixture',
  failed = false,
  rows = [],
  reads = 0, metadataFailed = false
const original = { ...process.env },
  originalFetch = global.fetch
Object.assign(process.env, {
  APP_ENV: 'uu',
  NEXT_PUBLIC_SUPABASE_URL: 'https://staging.example.test',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'public-fixture-key',
})
delete process.env.UU_PUBLIC_STAGING_ORIGIN
global.fetch = async () => { throw new Error('Unmocked network prohibited in offline contract') }
function query(table) {
  const filters = []
  let start = 0,
    end = 24
  const q = {
    select(columns) {
      assert.equal(
        columns,
        table === 'profiles'
          ? (columns === 'id,display_name' ? 'id,display_name' : 'id,username,display_name,avatar_path')
          : 'id,title,description,price_cents,currency,category,subcategory,condition,listing_channel,preferred_payment_mode,preferred_fulfillment,meeting_area,meeting_location,meeting_location_provider,meeting_place_id,meeting_location_detail,estimated_delivery_fee_cents,preferred_delivery_method,preferred_delivery_area,status,created_at,updated_at,published_at,listing_images(id,path,slot,ready,storage_bucket)'
      )
      return q
    },
    eq(key, value) {
      filters.push((row) => row[key] === value)
      return q
    },
    is(key, value) {
      filters.push((row) => row[key] === value)
      return q
    },
    not(key, op, value) {
      assert.equal(op, 'is')
      assert.equal(value, null)
      filters.push((row) => row[key] !== null)
      return q
    },
    order() {
      return q
    },
    range(a, b) {
      start = a
      end = b
      return q
    },
    async single() {
      const row = actor ? { id: actor.id, display_name: 'Verified fixture' } : null
      return { data: row && filters.every((filter) => filter(row)) ? row : null, error: null }
    },
    async maybeSingle() {
      const profile = {
        id,
        username: profileUsername,
        username_normalized: profileUsername.toLowerCase(),
      }
      return {
        data:
          absent || !filters.every((filter) => filter(profile))
            ? null
            : {
                id,
                username: profileUsername,
                display_name: 'Public Seller',
                avatar_path: avatarPath,
                email: 'DO_NOT_PUBLISH_EMAIL',
                legal_name: 'DO_NOT_PUBLISH_NAME',
              },
        error: failed ? {} : null,
      }
    },
    then(resolve, reject) {
      return Promise.resolve({
        data: rows
          .filter((row) => filters.every((f) => f(row)))
          .slice(start, end + 1),
        error: failed ? {} : null,
      }).then(resolve, reject)
    },
  }
  return q
}
function loadClient() {
  return {
    auth: {
      getUser: async () => {
        reads++
        return { data: { user: actor }, error: null }
      },
    },
    from: query,
    rpc: async (name, args) => {
      assert.equal(name, 'marketplace_get_resale_seller_details')
      assert.deepEqual(args, { p_seller: id })
      return metadataFailed
        ? { data: null, error: {} }
        : {
            data: {
              about: 'Public introduction',
              story: 'Public story',
              memberSince: '2026-10-01T00:00:00Z',
              emailVerified: true,
              uwoVerified: false,
              ignored: 'DO_NOT_PUBLISH',
            },
            error: null,
          }
    },
    storage: {
      from: () => ({
        getPublicUrl: (photo) => ({
          data: { publicUrl: 'https://images.example.test/' + photo },
        }),
      }),
    },
  }
}
const cache = new Map()
function load(file) {
  if (cache.has(file)) return cache.get(file)
  const m = { exports: {} }
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: 1, target: 7, jsx: 4, esModuleInterop: true },
  }).outputText
  new Function('require', 'module', 'exports', code)(
    (name) => {
      if (name === '@/lib/supabase/server')
        return { createMarketplaceClient: loadClient }
      if (name === '@/components/listings/published-listing-card')
        return {
          PublishedListingCard: ({ listing }) =>
            React.createElement(
              'div',
              { 'data-published-listing': listing.id },
              listing.title
            ),
        }
      if (name === 'next/head')
        return {
          __esModule: true,
          default: ({ children }) =>
            React.createElement(React.Fragment, null, children),
        }
      if (name === '@ui/link/link')
        return { Link: (props) => React.createElement('a', props) }
      if (name.endsWith('.css'))
        return {
          __esModule: true,
          default: new Proxy({}, { get: (_, key) => String(key) }),
        }
      if (name.startsWith('@/')) {
        const f = name.slice(2)
        return load(fs.existsSync(f + '.ts') ? f + '.ts' : f + '.tsx')
      }
      if (name.startsWith('.')) {
        const f = require('node:path').resolve(
          require('node:path').dirname(file),
          name
        )
        return load(fs.existsSync(f + '.ts') ? f + '.ts' : f + '.tsx')
      }
      return require(name)
    },
    m,
    m.exports
  )
  cache.set(file, m.exports)
  return m.exports
}
async function main() {
  const service = load('lib/server/public-seller.ts'),
    route = load('pages/seller/[id].tsx'),
    profile = load('lib/server/stripe-seller-profile.ts'),
    client = loadClient(),
    getSeller = (...args) => service.getPublicSeller(client, ...args)
  const make = (n, patch = {}) => ({
    id: id.slice(0, -2) + String(n).padStart(2, '0'),
    seller_id: id,
    title: 'Public item ' + n,
    price_cents: 1200,
    currency: 'CAD',
    category: 'Electronics',
    subcategory: 'Cameras',
    condition: 'good',
    description: 'Public description',
    listing_channel: 'resale',
    preferred_payment_mode: 'uu_pay',
    preferred_fulfillment: 'ON_CAMPUS',
    meeting_location: 'User meeting label',
    estimated_delivery_fee_cents: 0,
    created_at: '2026-10-16',
    updated_at: '2026-10-16',
    status: 'available',
    published_at: '2026-10-16',
    archived_at: null,
    listing_images: [
      { path: 'not-ready', slot: 0, ready: false },
      { path: 'ready', slot: 1, ready: true },
    ],
    email: 'DO_NOT_PUBLISH_EMAIL',
    ...patch,
  })
  rows = [
    make(1),
    make(2, { status: 'sold' }),
    make(3, { published_at: null }),
    make(4, { seller_id: 'another-seller' }),
    make(5, { archived_at: '2026-10-17' }),
  ]
  const verifiedActor = actor
  actor = null
  await assert.rejects(() => getSeller(id), { status: 401 })
  actor = { ...verifiedActor, email_confirmed_at: null }
  await assert.rejects(() => getSeller(id), { status: 403 })
  actor = verifiedActor
  const seller = await getSeller(id)
  const detailed = await getSeller(id,1,15,true)
  assert.equal(detailed.details.about,'Public introduction')
  assert.equal(detailed.details.emailVerified,true)
  assert.equal(detailed.details.uwoVerified,false)
  assert(!JSON.stringify(detailed).includes('DO_NOT_PUBLISH'))
  metadataFailed=true
  const unavailable = await getSeller(id,1,15,true)
  assert.equal(unavailable.detailsUnavailable,true)
  assert.equal(unavailable.details,undefined)
  assert.equal(unavailable.listings.length,1)
  metadataFailed=false
  assert.deepEqual(await getSeller('sellerfixture'), seller)
  assert.deepEqual(await getSeller('SELLERFIXTURE'), seller)
  assert.equal(await getSeller('missing_seller'), null)
  profileUsername = 'demo_seller_a'
  assert.equal((await getSeller('DEMO_SELLER_A')).identifier, id)
  assert.equal(await getSeller('demo_seller_b'), null)
  assert.equal(await getSeller('SellerFixture'), null)
  assert.equal((await getSeller(id)).username, 'demo_seller_a')
  profileUsername = 'SellerFixture'
  assert.equal(seller.listings.length, 1)
  assert(seller.listings[0].photoUrls[0].endsWith('/ready'))
  const oldMedia = rows[0].listing_images
  rows[0].listing_images = [
    {
      id,
      path: 'private/path',
      slot: 1,
      ready: true,
      storage_bucket: 'listing-images-private',
    },
  ]
  assert.equal(
    (await getSeller(id)).listings[0].photoUrls[0],
    '/api/listing-media/' + id
  )
  rows[0].listing_images = oldMedia

  assert.equal(seller.avatarUrl, null)
  avatarPath = id + '/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp'
  const withAvatar = await getSeller(id)
  assert.equal(
    withAvatar.avatarUrl,
    '/api/profile/avatar/' + id + '?v=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  )
  assert(!('avatar_path' in withAvatar))
  avatarPath = null
  assert(
    !Object.values(seller.listings[0]).includes(undefined),
    'SSR-safe projection'
  )
  assert.equal(seller.listings[0].condition, 'good')
  assert.equal(seller.listings[0].category, 'Electronics')
  assert.equal(seller.listings[0].seller.displayName, 'Public Seller')
  assert.deepEqual(seller.listings[0].meetingLocation, {
    label: 'User meeting label',
  })
  assert(!JSON.stringify(seller).includes('DO_NOT_PUBLISH'))
  assert(!('email' in seller.listings[0]))
  assert(!JSON.stringify(seller).includes('DO_NOT_PUBLISH'))
  const markup = renderToStaticMarkup(
    React.createElement(route.default, { seller })
  )
  for (const label of [
    'Usual &amp; Unusual',
    'SellerFixture',
    'Seller on Usual',
    'Public item 1',
  ])
    assert(markup.includes(label))
  assert(!markup.includes('DO_NOT_PUBLISH'))
  rows = []
  assert(
    renderToStaticMarkup(
      React.createElement(route.default, {
        seller: await getSeller(id),
      })
    ).includes('No active listings right now.')
  )
  rows = Array.from({ length: 26 }, (_, n) => make(n))
  const first = await getSeller(id),
    second = await getSeller(id, 2)
  assert.equal(first.listings.length, 24)
  assert(first.hasNextPage)
  assert.equal(second.listings.length, 2)
  const marketFirst = await getSeller(id, 1, 15)
  const marketSecond = await getSeller(id, 2, 15)
  assert.equal(marketFirst.listings.length, 15)
  assert.equal(marketFirst.hasNextPage, true)
  assert.equal(marketSecond.listings.length, 11)
  assert.equal(marketSecond.hasNextPage, false)
  const before = reads
  assert.equal(await getSeller('../invalid'), null)
  assert.equal(await getSeller(id, NaN), null)
  assert.equal(reads, before)
  const headers = {},
    res = { setHeader: (k, v) => (headers[k] = v) }
  const context = { params: { id }, query: {}, req: {}, res, resolvedUrl: '/seller/' + id }
  actor = null
  const blocked = await route.getServerSideProps(context)
  assert.equal(blocked.redirect.permanent, false)
  assert.equal(blocked.redirect.destination, '/?auth=signin&next=' + encodeURIComponent('/seller/' + id))
  assert(!('props' in blocked))
  actor = verifiedActor
  absent = true
  assert.deepEqual(
    await route.getServerSideProps(context),
    { notFound: true }
  )
  absent = false
  failed = true
  assert.deepEqual(
    await route.getServerSideProps(context),
    { props: { __uuMarketplaceActor: actor.id, seller: null } }
  )
  assert.equal(res.statusCode, 503)
  failed = false
  const authenticatedPage = await route.getServerSideProps(context)
  assert.equal(authenticatedPage.props.__uuMarketplaceActor, actor.id)
  assert.equal(authenticatedPage.props.seller.identifier, id)
  assert(headers['Cache-Control'].includes('no-store'))
  let fetches = 0
  global.fetch = async (url, options) => {
    fetches++
    assert.equal(url, 'https://uu-staging.example.org/seller/' + id)
    assert.equal(options.redirect, 'error')
    assert(!options.headers)
    return new Response(`<article data-public-seller-id="${id}"></article>`, {
      headers: { 'content-type': 'text/html' },
    })
  }
  assert.deepEqual(await profile.sellerOnboardingProfile(id), {
    product_description: profile.sellerProductDescription,
  })
  assert.equal(fetches, 0)
  for (const origin of [
    'http://localhost:3000',
    'https://localhost',
    'https://127.0.0.1',
    'https://example.test',
    'https://user:pass@staging.example.org',
    'https://staging.example.org/path',
  ]) {
    process.env.UU_PUBLIC_STAGING_ORIGIN = origin
    await assert.rejects(() => profile.sellerOnboardingProfile(id))
    assert.equal(fetches, 0)
  }
  // Fixture URL is intercepted above, never sent to Stripe or the network.
  process.env.UU_PUBLIC_STAGING_ORIGIN = 'https://uu-staging.example.org'
  process.env.APP_ENV = 'staging'
  await assert.rejects(() => profile.sellerOnboardingProfile(id), { status: 503 })
  assert.equal(fetches, 0)
  process.env.APP_ENV = 'uu'
  assert.equal(
    (await profile.sellerOnboardingProfile(id)).business_url,
    'https://uu-staging.example.org/seller/' + id
  )
  global.fetch = async () => new Response('Login required', { status: 401 })
  await assert.rejects(() => profile.sellerOnboardingProfile(id))
  global.fetch = async () =>
    new Response('<html>Generic homepage</html>', {
      headers: { 'content-type': 'text/html' },
    })
  await assert.rejects(() => profile.sellerOnboardingProfile(id))
  console.log(
    'PASS verified seller projection, anonymous and unverified rejection, active/published/unarchived ownership filters, no private fields, empty/pagination/404/503 SSR, localhost rejection and exact public page validation'
  )
}
main()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => {
    global.fetch = originalFetch
    for (const key of Object.keys(process.env))
      if (!(key in original)) delete process.env[key]
    Object.assign(process.env, original)
  })
