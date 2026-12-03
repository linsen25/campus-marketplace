const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const base = 'components/listings/'
const read = name => fs.readFileSync(name, 'utf8')
for (const name of ['homepage-listing-demo.tsx','welcome-resale-card.tsx','welcome-resale-gallery.tsx']) {
  const result = ts.transpileModule(read(base+name), {fileName:name,compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS},reportDiagnostics:true})
  assert.equal(result.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0,name)
}
const card = read(base+'welcome-resale-card.tsx'), gallery = read(base+'welcome-resale-gallery.tsx')
const realCard = read(base+'published-listing-card.tsx')
assert(card.includes('renderPublishedListingCard({')); assert(realCard.includes('return renderPublishedListingCard({'))
for (const symbol of ['marketLayout','ListingCardSummary','ListingIdentityPresentation','ListingThumbnailStrip','ListingPhotoPreview','PublishedListingDetails','ListingFavoriteControl','Make New Offer','Contact Seller']) assert(realCard.includes(symbol),symbol)
assert(!card.includes('demoReviews') && !card.includes('ReviewCard'))
for (const forbidden of ['useListingIdentity','useMarketplaceSession','useMessageSeller','useListingOfferContext','recordMarketplaceView','favorites-api','fetch(','openAuth']) assert(!card.includes(forbidden),forbidden)
for (const symbol of ['gsap.timeline','tl.kill()','IntersectionObserver','ResizeObserver','visibilitychange','clearTimeout','5000','AnimatePresence','2000','reduced !== false','selection.delay','keyboardFocus']) assert(gallery.includes(symbol),symbol)
const manifest=JSON.parse(read('public/static/images/uu-welcome-photo-sources.json'))
assert.equal(manifest.photos.length,7)
for (const id of [7972653,25310186,15101871,7972647,34132717,37037744,33936691]) {const p=manifest.photos.find(x=>x.photoId===id);assert(p);assert(gallery.includes(p.file));assert.equal(require('node:crypto').createHash('sha256').update(fs.readFileSync('public/static/images/'+p.file)).digest('hex'),p.sha256)}
console.log('PASS Welcome Resale source contracts: real Market presentation, local-only actions, gallery lifecycle and licensed local assets; not browser')

const vm=require('node:vm')
const jsx=(type,props,key)=>({type,props:props||{},key})
const css={__esModule:true,default:new Proxy({}, {get:(_,k)=>String(k)})}
let states=[],cursor=0,effects=[]
const react={useState:init=>{const i=cursor++;if(!(i in states))states[i]=typeof init==='function'?init():init;return [states[i],v=>{states[i]=typeof v==='function'?v(states[i]):v}]},useCallback:f=>f,useRef:v=>({current:v}),useEffect:f=>effects.push(f)}
const symbol=n=>Symbol(n)
const cardTypes=Object.fromEntries(['ListingCardSummary','ListingFavoriteControl','ListingIdentityPresentation','ListingPhotoPreview','ListingThumbnailStrip'].map(n=>[n,symbol(n)]))
const ExpandableCard=symbol('ExpandableCard'),ShiningButton=symbol('ShiningButton'),Details=symbol('Details')
const fixture={title:'Wooden accent chair',category:'Home & Dorm',subcategory:'Furniture',condition:'good',description:'Used',price:4500,photoUrls:['/chair.webp'],seller:{displayName:'Alex',westernEmailVerified:true}}
let reduced=false
const mocks={'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'fragment'},react,'lucide-react':new Proxy({}, {get:(_,k)=>String(k)}),'@/components/animata/button/shining-button':{__esModule:true,default:ShiningButton},'@/components/velora/expandable-card':{ExpandableCard},'@/lib/fixtures/homepage-listing-demo':{homepageListingDemo:fixture},'@/utils/format-listing-price':{formatListingPrice:n=>`CA$${n/100}`},'./listing-card-presentation':{...cardTypes,listingCardRadius:16},'./listing-media':{ListingMedia:symbol('ListingMedia')},'./published-listing-details':{PublishedListingDetails:Details},'./use-home-reduced-motion':{useHomeReducedMotion:()=>reduced},'gsap':{gsap:{}},'motion/react':{AnimatePresence:'presence',motion:{div:'motion-div'}}}
function load(name){const mod={exports:{}};const js=ts.transpileModule(read(base+name),{fileName:name,compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText;vm.runInNewContext(js,{exports:mod.exports,module:mod,require:id=>{if(id.endsWith('.module.css'))return css;assert(Object.hasOwn(mocks,id),id);return mocks[id]},window:{setTimeout:(f,delay)=>{timer=f;timerDelay=delay;return 1},clearTimeout:()=>{timer=null}}});return mod.exports}
function nodes(tree,pred){if(Array.isArray(tree))return tree.flatMap(n=>nodes(n,pred));if(!tree||typeof tree!=='object')return [];return [...(pred(tree)?[tree]:[]),...nodes(tree.props?.children,pred)]}
function render(fn){cursor=0;effects=[];return fn()}
const failLive=()=>{throw Error('Welcome must not invoke a live hook')}
Object.assign(mocks, {
  '@/components/listings/content-state-error':{ContentReadError:symbol('ContentReadError')},
  '@/components/auth/auth-modal':{useAuthModal:failLive},
  '@/lib/favorites-api':{favoriteState:failLive,setFavorite:failLive},
  '@/lib/listing-metadata':{listingConditions:[]},
  '@/lib/record-marketplace-view':{recordMarketplaceView:failLive},
  '@/lib/public-seller':{publicSellerIdentifierPattern:/^[0-9a-f-]{36}$/},
  './marketplace-session':{useMarketplaceSession:failLive},
  './use-listing-offer-context':{useListingOfferContext:failLive},
  './use-message-seller':{useMessageSeller:failLive},
  '@/components/shops/report-shop-action':{ReportAction:failLive,ReportIconTrigger:symbol('ReportIconTrigger')},
  '@/components/ui/fading-dialog':{FadingDialog:symbol('FadingDialog')},
})
mocks['./published-listing-card']=load('published-listing-card.tsx')
const Card=load('welcome-resale-card.tsx').WelcomeResaleCard
let tree=render(Card), exp=nodes(tree,n=>n.type===ExpandableCard)[0]
assert(exp.props.marketLayout);assert.equal(exp.props.collapsedContent.type,cardTypes.ListingCardSummary)
assert.equal(exp.props.expandedMediaBelow.type,cardTypes.ListingThumbnailStrip)
const collapsedIdentity=nodes(tree,n=>n.type===cardTypes.ListingIdentityPresentation)[0].props.identity
assert.equal(collapsedIdentity.avatar,'/static/images/uu-welcome-alex-avatar.svg')
assert.equal(collapsedIdentity.summary.reviewCount,1);assert.equal(collapsedIdentity.summary.averageRating,4)
assert(fs.existsSync('public'+collapsedIdentity.avatar))
assert(read(base+'homepage-listing-demo.tsx').includes('Example listing · fictional seller and sample rating'))
assert.equal(nodes(tree,n=>n.type==='button'&&n.props.className==='identityFooter')[0].props.children.type,cardTypes.ListingIdentityPresentation)
nodes(tree,n=>n.type===cardTypes.ListingFavoriteControl)[0].props.onChange(true)
exp=nodes(render(Card),n=>n.type===ExpandableCard)[0];exp.props.onOverlayActiveChange(true)
tree=render(Card);exp=nodes(tree,n=>n.type===ExpandableCard)[0];const top=exp.props.renderTopAction(()=>{})
assert.equal(nodes(top,n=>n.type===cardTypes.ListingFavoriteControl)[0].props.liked,true)
const headerIdentity=nodes(top,n=>n.type===cardTypes.ListingIdentityPresentation)[0]
assert.equal(headerIdentity.props.reportAction,undefined)
assert.equal(headerIdentity.props.identity.avatar,collapsedIdentity.avatar)
const actions=nodes(top,n=>n.props.className==='identityHeaderActions')[0].props.children
assert.equal(actions[0].type,mocks['@/components/shops/report-shop-action'].ReportIconTrigger)
assert.equal(actions[0].props.triggerLabel,'Report Resale Product')
assert.equal(actions[1].type,ShiningButton);assert.equal(actions[1].props.children,'View Seller')
assert.equal(actions[3].props['aria-label'],'Close product details')
assert.equal(headerIdentity.props.listing.seller.uwoEmailVerified,true)
assert(!realCard.includes('ChevronRight'))
assert.match(read(base+'published-listing-card.module.css'),/\.identityFooter \.identityRating \{ flex: 0 0 auto; margin-left: auto; justify-content: flex-end; min-width: 0; \}/)
assert(nodes(top,n=>n.type===ShiningButton&&n.props.children==='View Seller').length)
assert(exp.props.opaqueMediaEntrance)
exp.props.renderCloseAction().props.onClick();tree=render(Card);assert(nodes(tree,n=>n.props.role==='status'&&String(n.props.children).includes('No seller has been contacted')).length)
exp=nodes(tree,n=>n.type===ExpandableCard)[0];nodes(exp.props.primaryAction,n=>n.type===ShiningButton)[0].props.onClick();tree=render(Card);assert(nodes(tree,n=>n.props.role==='status'&&String(n.props.children).includes('No offer has been sent')).length)
exp=nodes(tree,n=>n.type===ExpandableCard)[0];exp.props.expandedMediaBelow.props.onPreview(0);tree=render(Card);assert(nodes(tree,n=>n.type===cardTypes.ListingPhotoPreview).length);exp.props.onOverlayActiveChange(false);tree=render(Card);assert.equal(nodes(tree,n=>n.type===cardTypes.ListingPhotoPreview).length,0)
let timer=null, timerDelay=null
const Gallery=load('welcome-resale-gallery.tsx').WelcomeResaleGallery
states=[];tree=render(Gallery)
const button=(t,label)=>nodes(t,n=>n.type==='button'&&n.props['aria-label']===label)[0]
assert.equal(button(tree,'Campus life').props['aria-pressed'],true)
assert.equal(button(tree,'Next photo'),undefined);assert.equal(button(tree,'Pause slideshow'),undefined)
button(tree,'Second life').props.onClick();tree=render(Gallery);assert.equal(button(tree,'Second life').props['aria-pressed'],true)
// Visibility/foreground simulated only; actual browser observers not executed.
states[2]=true;states[3]=true;tree=render(Gallery);let cleanup=effects[2]();assert.equal(timerDelay,5000);assert.equal(typeof timer,'function');timer();cleanup();tree=render(Gallery);assert.equal(button(tree,'Community').props['aria-pressed'],true)
cleanup=effects[2]();assert.equal(timerDelay,2000);cleanup();button(tree,'Community').props.onClick();tree=render(Gallery);cleanup=effects[2]();assert.equal(timerDelay,5000);cleanup()
reduced=true;tree=render(Gallery);effects[2]();assert.equal(timer,null)
console.log('PASS actual offline Resale card and gallery callbacks: local actions, preview, manual 5s hold, automatic 2s, reduced motion; mocked UI/visibility only')

// Each section renders a full gallery before its real card and explanatory text.
for (const file of ['homepage-listing-demo.tsx','homepage-shop-demo.tsx']) {
  const source=read(base+file)
  assert(source.indexOf('className={styles.fullGallery}') < source.indexOf('className={styles.productStoryRow}'))
  assert(source.indexOf('data-demo-enter="card"') < source.indexOf('data-demo-enter="copy"'))
  assert(!source.includes('listingDemoRow') && !source.includes('shopDemoRow'))
}
const layout=read(base+'homepage-listing-demo.module.css')
assert(layout.includes('grid-template-columns: minmax(0, 1fr) minmax(0, 1fr)'))
assert(layout.includes('.productStoryRow { grid-template-columns: minmax(0, 1fr);'))
const ShopGallery=()=>Gallery({variant:'shop'})
reduced=false;states=[];tree=render(ShopGallery)
assert.equal(nodes(tree,n=>n.props['data-welcome-shop-gallery']===true).length,1)
assert.equal(button(tree,'Create').props['aria-pressed'],true)
button(tree,'Showcase').props.onClick();tree=render(ShopGallery);assert.equal(button(tree,'Showcase').props['aria-pressed'],true)
states[2]=true;states[3]=true;tree=render(ShopGallery);cleanup=effects[2]();assert.equal(timerDelay,5000);timer();cleanup();tree=render(ShopGallery);assert.equal(button(tree,'Grow').props['aria-pressed'],true)
cleanup=effects[2]();assert.equal(timerDelay,2000);timer();cleanup();tree=render(ShopGallery);assert.equal(button(tree,'Create').props['aria-pressed'],true)
assert(!card.includes('Seller reviews · New') && !card.includes('Product reviews · 0'))
assert(layout.includes('.productStoryRow { align-items: stretch; }') && layout.includes('.storyFeatures'))
assert.match(layout,/\.productStoryCopy \{ max-width: none;[^}]*justify-content: flex-start/)
assert.match(layout,/\.storyFeatures \{[^}]*align-content: stretch/)
assert.match(layout,/\.storyFeature \{[^}]*border-radius: 14px/)
assert(!layout.includes('justify-content: space-between'))
console.log('PASS shared Shop gallery timing; same Market renderer; no added review sections; top-aligned story contracts')
