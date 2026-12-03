const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const read = p => fs.readFileSync(p, 'utf8')
// Execute actual JSX functions as plain trees. This is a logic contract, NOT a browser test.
const jsx = (type, props) => ({ type, props: props || {} })
const walk = function* (node) {
  if (Array.isArray(node)) { for (const child of node) yield* walk(child); return }
  if (!node || typeof node !== 'object' || !node.props) return
  yield node
  yield* walk(node.props.children)
}
const text = node => Array.isArray(node) ? node.map(text).join(' ') : typeof node === 'string' || typeof node === 'number' ? String(node) : node?.props ? text(node.props.children) : ''
const mockReact = { useState: initial => [initial, () => {}], useRef: current => ({current}), useEffect: () => {}, useCallback: fn => fn }
const mock = () => null
const styles = new Proxy({}, {get: (_, key) => key === '__esModule' ? false : String(key)})
const id = '12345678-1234-4234-8234-123456789abc'
const shopId = '22222222-2222-4222-8222-222222222222'
let requests = [], profiles = 0
let sessionSeller, offerEnabled = false, contactCalls = 0, offerCalls = 0
const Expandable = () => null
const api = {
  getPublicReviews: async input => { requests.push(input); return {summary: {subjectId:input.subjectId,subjectType:input.subjectType,reviewCount:2,averageRating:4.5},reviews:[],nextCursor:null} },
  subscribeReviewChanges: () => () => {},
}
const mocks = {
  react: mockReact, 'react/jsx-runtime': { jsx, jsxs:jsx, Fragment:Symbol('fragment') },
  'lucide-react': { X:mock, ChevronRight:mock, Star:mock },
  '@/components/react-bits/pulse-heart': mock,
  '@/components/animata/button/shining-button': mock,
  '@/components/shops/report-shop-action': {ReportAction:mock},
  '@/components/listings/content-state-error': {ContentReadError:mock},
  '@/components/filter-interaction': mock,
  '@/components/reviews/rating-stars': { RatingStars:mock },
  '@/components/reviews/review-card': { ReviewCard:mock },
  '@/components/reviews/use-shop-reviews': { useShopReviews:(subjectId,subjectType) => ({summary:subjectId?{subjectId,subjectType,reviewCount:2,averageRating:4.5}:null,reviews:[],loading:false,error:'',retry(){}}), ratingBucket:()=>5, sortReviews:r=>r },
  '@/components/shops/shop-pro-badge': { ShopProBadge:mock },
  '@/components/shops/public-identity-badge': { PublicOwnerVerificationBadge: 'PublicOwnerVerificationBadge' },
  '@/components/ui/user-avatar': { UserAvatar:mock },
  '@/components/ui/skeleton': { Skeleton:mock },
  '@/components/reviews/product-reviews': { ShopProductReviewEntry:mock },
  '@/components/ui/fading-dialog': { FadingDialog:mock },
  '@/components/velora/image-slider': { ImageSlider:mock },
  '@/lib/public-seller': { publicSellerIdentifierPattern:/^[0-9a-f-]{36}$/i },
  '@/lib/public-shop-api': { readPublicShop: async () => ({state:'available',shop:{id:shopId,sellerProfileId:id,username:'testshop',shopName:'Test shop',badgeTier:'plus',emailVerified:true}}) },
  '@/lib/reviews-api': api,
  '@/lib/listing-metadata': { listingConditions:[{value:'good',label:'Good'}] },
  '@/lib/market-taxonomy': { isMarketPair:()=>true },
  '@/utils/format-listing-price': { formatListingPrice:n=>`CA$${n/100}` },
  './listing-media': { ListingMedia:mock },
  '@/components/auth/auth-modal': { openAuth:mock, useAuthModal:()=>({openAuth:mock}) },
  '@/components/velora/expandable-card': { ExpandableCard:Expandable },
  '@/lib/favorites-api': { favoriteState:mock,setFavorite:mock },
  '@/lib/record-marketplace-view': { recordMarketplaceView:mock },
  './marketplace-session': { useMarketplaceSession:()=>({seller:sessionSeller}) },
  './use-listing-offer-context': { useListingOfferContext:()=>({enabled:offerEnabled,disabled:false,busy:false,label:'Make Offer',reason:'',open:()=>{offerCalls++}}) },
  './use-message-seller': { useMessageSeller:()=>({busy:false,contact:()=>{contactCalls++}}) },
  './listing-card-presentation': { ListingCardSummary:mock, ListingIdentityPresentation:mock, ListingPhotoPreview:mock, ListingThumbnailStrip:mock, useListingIdentity:()=>({}), ListingFavoriteControl:mock, listingCardRadius:16 },
  './published-listing-details': { PublishedListingDetails:mock },
}
function load(path, extra='') {
  const result = ts.transpileModule(read(path)+extra,{reportDiagnostics:true,compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2020,esModuleInterop:true}})
  assert.deepEqual((result.diagnostics||[]).filter(d=>d.category===ts.DiagnosticCategory.Error),[])
  const m={exports:{}}
  new Function('require','module','exports',result.outputText)(name=>{
    if(name.endsWith('.module.css')) return styles
    if(Object.hasOwn(mocks,name)) return mocks[name]
    throw Error('Unexpected test import: '+name)
  },m,m.exports)
  return m.exports
}
async function main() {
  const p='components/listings/listing-card-presentation.tsx'
  const {ListingThumbnailStrip, ListingPhotoPreview, __readIdentity} = load(p,'\nexport { readIdentity as __readIdentity }\n')
  const images=Array.from({length:6},(_,i)=>`/photo${i+1}.jpg`)
  let selections=[],groups=[],previews=[]
  const strip=(photos,index,mobile=false)=>ListingThumbnailStrip({images:photos,activeIndex:index,mobile,onSelect:n=>selections.push(n),onGroup:n=>groups.push(n),onPreview:n=>previews.push(n)})
  const nodes=(tree, predicate)=>[...walk(tree)].filter(predicate)
  let tree=strip(images.slice(0,1),0)
  assert.equal(nodes(tree,n=>n.props.className==='thumbnail').length,4)
  assert.equal(nodes(tree,n=>n.type==='button'&&n.props.className==='thumbnail').length,1)
  tree=strip(images,3)
  const track=t=>nodes(t,n=>n.props.className==='thumbnailTrack')[0]
  assert.equal(track(tree).props.style.transform,'translateX(-0%)')
  tree=strip(images,4)
  assert.equal(track(tree).props.style.transform,'translateX(-100%)')
  const pages=nodes(tree,n=>n.props.className==='thumbnailPage')
  assert.equal(pages.length,2); assert.equal(pages[0].props['aria-hidden'],true)
  assert.equal(nodes(pages[1],n=>n.props.className==='thumbnail').length,4)
  assert.equal(nodes(pages[1],n=>n.type==='button'&&n.props.className==='thumbnail').length,2)
  tree=strip(images,0)
  nodes(tree,n=>n.props['aria-label']==='Open product photo 2')[0].props.onClick()
  assert.deepEqual(selections,[1]); assert.deepEqual(previews,[1])
  selections=[]; previews=[]
  tree=strip(images,0,true)
  nodes(tree,n=>n.props['aria-label']==='Open product photo 3')[0].props.onClick()
  assert.deepEqual(selections,[2]); assert.deepEqual(previews,[2])
  const vp=nodes(tree,n=>n.props.className==='thumbnailViewport')[0].props
  vp.onTouchStart({touches:[{clientX:200,clientY:40}]});vp.onTouchEnd({changedTouches:[{clientX:80,clientY:42}]})
  assert.deepEqual(groups,[4])
  nodes(tree,n=>n.props['aria-label']==='Open product photo 3')[0].props.onClick()
  assert.deepEqual(previews,[2], 'swipe must not open preview')
  const viewer = ListingPhotoPreview({images,title:'Product',index:2,onIndexChange:n=>selections.push(n),onClose(){}})
  const zoomSlider = nodes(viewer,n=>n.props.zoomable===true)[0]
  assert.equal(zoomSlider.props.activeIndex,2)
  viewer.props.onKeyDownCapture({key:'ArrowRight',target:{closest:()=>null},preventDefault(){},stopPropagation(){}})
  assert.deepEqual(selections,[2,3])
  tree=strip(images,4,true)
  const back=nodes(tree,n=>n.props.className==='thumbnailViewport')[0].props
  back.onTouchStart({touches:[{clientX:80,clientY:40}]});back.onTouchEnd({changedTouches:[{clientX:200,clientY:42}]})
  assert.deepEqual(groups,[4,0])
  const base={id,listingChannel:'resale',title:'Product',price:1500,condition:'good',category:'Home',subcategory:'Furniture',description:'Real description',seller:{id,displayName:'Seller'},photoUrls:images,status:'available',preferredPaymentMode:'interac_etransfer',preferredFulfillment:'ON_CAMPUS',meetingArea:'ON_CAMPUS',meetingLocation:{label:'Library',placeId:'NEVER_RENDER_ID'},meetingLocationDetail:'Door',estimatedDeliveryFeeCents:500}
  const oldFetch=global.fetch
  global.fetch=async()=>{profiles++;return {ok:true,json:async()=>({sellerId:id,avatarUrl:'/avatar'})}}
  try {
    const p1=__readIdentity(base,'test-resale',false),p2=__readIdentity(base,'test-resale',false)
    assert.equal(p1,p2,'same-seller requests deduplicated')
    assert.equal((await p1).summary.averageRating,4.5);assert.equal(profiles,1)
    const shop={...base,listingChannel:'shop',shop:{id:shopId,username:'testshop',shopName:'Test shop'}}
    const result=await __readIdentity(shop,'test-shop',false)
    assert.equal(result.shop.badgeTier,'plus');assert.equal(result.summary.subjectType,'shop')
    assert.deepEqual(requests.map(r=>[r.subjectType,r.subjectId,r.limit]),[['resale_seller',id,1],['shop',shopId,1]])
  } finally {global.fetch=oldFetch}
  const {PublishedListingDetails}=load('components/listings/published-listing-details.tsx')
  const meet=PublishedListingDetails({listing:base,marketLayout:true})
  assert.match(text(meet),/Interac e-Transfer/);assert.match(text(meet),/Library/);assert.doesNotMatch(text(meet),/Delivery estimate|NEVER_RENDER_ID|Product Reviews/)
  const deliver=PublishedListingDetails({listing:{...base,listingChannel:'shop',inventoryStatus:'low_stock',inventory:{availableQuantity:98765},preferredPaymentMode:'uu_pay',preferredFulfillment:'DELIVERY'},marketLayout:true})
  assert.equal(nodes(deliver,n=>n.props.listing?.listingChannel==='shop' && n.type===mock).length,1)
  assert.match(text(deliver),/UU Pay/);assert.match(text(deliver),/Delivery estimate/);assert.match(text(deliver),/Low stock/);assert.doesNotMatch(text(deliver),/Product Reviews|Loading product rating/);assert.doesNotMatch(text(deliver),/Library|NEVER_RENDER_ID|98765|Meeting area/)
  const card=read('components/listings/published-listing-card.tsx'),layout=read('components/velora/expandable-card.tsx'),css=read('components/velora/expandable-card.module.css')
  assert(card.includes("marketLayout ? 'green' : 'white'"));assert(card.includes('afterClose.current = viewIdentity; close()'))
  assert(layout.includes('setInlineMarketActions(query.matches)')); assert(css.includes('margin-top: auto; min-width: 0; padding: 24px 0 0'))
  assert(layout.includes('marketLayout && inlineMarketActions && !hideActions'))
  const footerCss=read('components/listings/published-listing-card.module.css')
  assert.doesNotMatch(card,/ChevronRight/,'no trailing arrow on either product card')
  assert.match(card,/className=\{styles.identityFooter\}[^>]*onClick=\{viewIdentity\}/,'identity navigation remains accessible')
  assert.match(footerCss,/\.identityFooter \.identityText \{ flex: 1; flex-direction: row; align-items: center; gap: 6px; \}/,'shared desktop single-row identity')
  assert.match(footerCss,/\.identityFooter \.identityRating \{ flex: 0 0 auto; margin-left: auto; justify-content: flex-end; min-width: 0; \}/,'shared right-aligned rating')
  assert.doesNotMatch(footerCss,/\[data-product-card-channel='shop'\] \.identityFooter \.identityText/,'same row for both channels')
  const {PublishedListingCard}=load('components/listings/published-listing-card.tsx')
  for (const channel of ['shop','resale']) {
    const listing={...base,listingChannel:channel, ...(channel==='shop'?{shop:{id:shopId,username:'testshop',shopName:'Test shop'}}:{})}
    const props=(marketLayout=true)=>nodes(PublishedListingCard({listing,marketLayout,onViewSeller:mock,onViewShop:mock}),n=>n.type===Expandable)[0].props
    sessionSeller={id}; offerEnabled=false
    let detail=props()
    assert.equal(detail.hideActions,false)
    let contact=detail.renderCloseAction(), offer=detail.primaryAction.props.children[0]
    assert.equal(contact.props.disabled,true); assert.equal(offer.props.disabled,true)
    assert.doesNotMatch(text(detail.primaryAction),/This is your own listing/)
    const header = detail.renderTopAction(()=>{})
    assert.match(text(header),channel==='shop'?/View Shop/:/View Seller/)
    const ownReport=nodes(header,n=>n.props.kind==='product')[0]
    assert.equal(ownReport.props.disabled,true,'own listing shows disabled report only')
    assert.equal(nodes(header,n=>n.props.expanded===true)[0].props.reportAction,undefined)
    const mainPhoto = nodes(detail.expandedMedia,n=>n.props.className==='desktopMainPhoto')[0]
    assert.equal(mainPhoto.props.onClick,undefined)
    assert.equal(mainPhoto.props.children.props.onClick,undefined)
    assert.equal(text(contact),'Contact Seller'); assert.equal(text(offer),'Make New Offer')
    contact.props.onClick(); offer.props.onClick()
    assert.equal(contactCalls,0); assert.equal(offerCalls,0)
    assert.equal(props(false).hideActions,true)
    sessionSeller={id:shopId}; offerEnabled=true
    detail=props(); contact=detail.renderCloseAction(); offer=detail.primaryAction.props.children[0]
    const newHeader=detail.renderTopAction(()=>{});const actions=nodes(newHeader,n=>n.props.className==='identityHeaderActions')[0].props.children
    const report=nodes(actions,n=>n.props.kind==='product')[0]
    assert.equal(report.props.kind,'product');assert.equal(report.props.iconOnly,true);assert.equal(report.props.targetId,id)
    assert.equal(report.props.disabled,false);assert.equal(actions[0],report);assert.equal(actions[3].props['aria-label'],'Close product details');assert.equal(nodes(detail.children,n=>n.props.kind==='product').length,0)
    assert.equal(nodes(props(false).expandedEyebrow,n=>n.props.kind==='product').length,1)
    assert.equal(contact.props.disabled,false); assert.equal(offer.props.disabled,false)
    assert.equal(contact.props.variant,channel==='shop'?'green':'purple')
    contact.props.onClick(); offer.props.onClick()
    assert.equal(contactCalls,1); assert.equal(offerCalls,1)
    contactCalls=0; offerCalls=0
    sessionSeller=undefined; offerEnabled=false
    detail=props(); assert.equal(detail.hideActions,false)
    assert.equal(nodes(detail.renderTopAction(()=>{}),n=>n.props.kind==='product')[0].props.disabled,false);
    assert.equal(detail.primaryAction.props.children[0].props.disabled,true)
  }
  const identity = load(p).ListingIdentityPresentation({listing:{...base,listingChannel:'shop',shop:{shopName:'Test shop'}},identity:{shop:{badgeTier:'plus',emailVerified:true}},expanded:true})
  assert.match(text(identity),/Test shop/); assert.doesNotMatch(text(identity),/Loading rating/)
  const badge=nodes(identity,n=>n.type==='PublicOwnerVerificationBadge')[0];assert.equal(badge.props.ownerId,id);assert.equal(badge.props.emailVerified,true)
  const expandedResale=load(p).ListingIdentityPresentation({listing:base,identity:{summary:{averageRating:4.5,reviewCount:2}},expanded:true});assert.equal(nodes(expandedResale,n=>n.props.className==='identityRating').length,0);assert.equal(nodes(expandedResale,n=>n.type==='PublicOwnerVerificationBadge').length,1);
  const closed=load(p).ListingIdentityPresentation({listing:base,identity:{},expanded:false});assert.equal(nodes(closed,n=>n.type==='PublicOwnerVerificationBadge').length,0)
  assert(layout.includes("document.querySelector('dialog[open]')"));assert(css.includes('align-self: center'));assert(css.includes('.marketDialog .media { aspect-ratio: auto'))
  assert(read('components/listings/market-layout.tsx').includes('onViewShop={listing.shop ? () => viewShop(listing) : undefined}'))
  console.log('PASS: four-slot grouping, swipe directions, thumbnail preview callback, identity dedup/subject scope, conditional Exchange Preferences, public stock only, opt-in Market hooks (logic contract; not DOM/browser/live API)')
}
main().catch(error=>{console.error(error);process.exitCode=1})
