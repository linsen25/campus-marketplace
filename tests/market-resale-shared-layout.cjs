const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const read = (p) => fs.readFileSync(p, 'utf8')
function load(p, mocks) {
  const m = { exports: {} }
  const code = ts.transpileModule(read(p), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText
  new Function('require', 'module', 'exports', code)((name) => {
    if (Object.hasOwn(mocks, name)) return mocks[name]
    if (name.endsWith('.module.css')) return new Proxy({}, { get: (_, key) => String(key) })
    return require(name)
  }, m, m.exports)
  return m.exports
}
async function main() {
  const layout = read('components/listings/market-layout.tsx')
  const page = read('components/shops/shop-page.tsx')
  const entry = read('components/shops/market-shop-detail.tsx')
  assert(layout.includes('resaleSellerId={selectedSeller}'))
  assert(layout.includes('onViewSeller={() => viewSeller('))
  assert(entry.includes('<ShopPage') && entry.includes('resaleSellerId={resaleSellerId}'))
  for (const component of ['ShopStorefrontHero', 'ShopStorefrontBackdrop', 'MarketListingFeed', 'MarketPagination', 'ReviewCard', 'RatingStars']) assert(page.includes('<' + component))
  for (const name of ['reviewSection','ratingSummaryCards','heroRatingBars','reviewControls','marketHero','storySection']) assert(page.includes('detailStyles.' + name))
  assert(page.includes("useShopReviews(resaleSellerId ?? shop.id, resale ? 'resale_seller' : 'shop')"))
  assert(page.includes('showReplies={!resale}'))
  const hook = read('components/reviews/use-shop-reviews.ts')
  assert(hook.includes('`${subjectType}:${shopId}`') && hook.includes('subjectType, subjectId:shopId'))
  assert(page.includes('data-uu-shop-market="true"'))
  assert(layout.includes("marketMode === 'shop' || selectedSeller ? 'true' : undefined"))
  assert(page.includes('useShopFavorite(resale ? undefined : initial.shop.id)'))
  assert(!fs.existsSync('components/listings/market-resale-detail.module.css'), 'No separate Resale stylesheet')
  const id = '12345678-1234-4234-8234-123456789abc'
  const seller = { identifier: id, username: 'Seller', avatarUrl: null, details: {about:'Books and electronics',story:'My story',memberSince:'2026-10-01T00:00:00Z',emailVerified:true,uwoVerified:false}, listings: [], page: 2, hasNextPage: false }
  let calls = []
  const details = load('lib/resale-seller-details.ts', {})
  const publicSeller = load('lib/public-seller.ts', {'./auth-username': {validUsername: () => true}, './resale-seller-details': details})
  const actorClient = {}
  const endpoint = load('pages/api/public-seller/[id].ts', {
    '@/lib/listing-validation': { ListingApiError: Error },
    '@/lib/server/marketplace-auth': { requireMarketplaceUser: async (client) => { assert.equal(client, actorClient); return { id } } },
    '@/lib/supabase/server': { createMarketplaceClient: () => actorClient },
    '@/lib/server/public-seller': { getPublicSeller: async (...args) => { calls.push(args); return seller } },
    '@/lib/public-seller': publicSeller,
  }).default
  const res = () => ({ setHeader() {}, status(n) { this.code = n; return this }, json(v) { this.body = v; return this } })
  let result = res()
  await endpoint({ method:'GET', query:{ id, page:'2' } }, result)
  assert.equal(result.code, 200); assert.deepEqual(calls, [[actorClient,id,2,15,true]])
  result = res(); await endpoint({ method:'POST', query:{ id } }, result); assert.equal(result.code, 405)
  result = res(); await endpoint({ method:'GET', query:{ id, page:'0' } }, result); assert.equal(result.code, 400)
  const priorFetch = global.fetch
  try {
    global.fetch = async (url) => { assert.equal(url, `/api/public-seller/${id}?page=2`); return { ok:true, status:200, json:async()=>seller } }
    const data = await publicSeller.readResaleStorefront(id, 2)
    assert.equal(data.shop.sellerProfileId,id); assert.equal(data.shop.id,undefined); assert.equal(data.page,2)
    assert.equal(data.shop.badgeTier,undefined)
    assert.equal(data.shop.description,'Books and electronics'); assert.equal(data.shop.about,'My story'); assert.equal(data.shop.emailVerified,true); assert.equal(data.shop.uwoVerified,false)
    global.fetch = async () => ({ok:true,status:200,json:async()=>({...seller,details:undefined,detailsUnavailable:true})})
    const unavailable = await publicSeller.readResaleStorefront(id,2)
    assert.equal(unavailable.shop.sellerDetailsUnavailable,true); assert.equal(unavailable.shop.emailVerified,undefined)
  } finally { global.fetch = priorFetch }
  const stub = () => React.createElement('span')
  const { ReviewCard } = load('components/reviews/review-card.tsx', {
    'lucide-react': Object.fromEntries(['ChevronLeft','ChevronRight','Flag','Reply','Star','StarHalf','X'].map(k => [k,stub])),
    '@/components/animata/button/shining-button': ({children})=>React.createElement('button',null,children),
    '@/components/ui/fading-dialog': { FadingDialog: stub },
    '@/components/shops/report-shop-action': { ReportAction: ({ kind, targetId }) => { assert.equal(kind, 'review'); assert.equal(targetId, id); return React.createElement('button', null, 'Report Review') } },
    '@/components/ui/user-avatar': { UserAvatar: stub },
    '@/components/ui/rating-02': { Rating02Expression: stub },
    '@/lib/reviews-api': { submitReviewReply: () => { throw Error('SSR must not mutate') } },
  })
  const review = { reviewId:id, subjectType:'resale_seller', ratingUnits:9, reviewerName:'Buyer', reviewedAt:'2026-11-30T00:00:00Z', quickTags:['Reliable'], comment:'Good exchange', photoUrls:['/example.jpg'], reply:null, canReply:true }
  const render = (props) => renderToStaticMarkup(React.createElement(ReviewCard,props))
  const markup = render({ review, showReplies:false, ownerMode:true })
  for (const text of ['Reliable','Good exchange','Open review photo 1','4.5 / 5','Report Review']) assert(markup.includes(text))
  assert(!markup.includes('Reply to this review'))
  const old = {...review,reply:{reply:'Old reply',repliedAt:review.reviewedAt}}
  assert(!render({review:old,showReplies:false}).includes('Old reply'))
  assert(render({review:{...review,subjectType:'shop'}}).includes('Reply to this review'))
  assert(render({review:{...old,subjectType:'shop'}}).includes('Old reply'))
  console.log('PASS: shared Shop storefront structure, seller API page size/identity and actual ReviewCard SSR reply gating; no live API/browser')
}
main().catch(e=>{console.error(e);process.exitCode=1})
