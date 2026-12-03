const assert = require('node:assert/strict')
const fs = require('node:fs')
const read = path => fs.readFileSync(path,'utf8')
const hero = read('components/shops/shop-storefront-preview.tsx')
const block = hero.slice(hero.indexOf('export function ShopStorefrontHero'),hero.indexOf('export function ShopStorefrontSummary'))
assert(!block.includes('Member since'))
assert(block.includes("subjectKind === 'shop' && shop.membershipTier"))
assert(block.indexOf('<Heading>{shop.name}</Heading>') < block.indexOf("subjectKind === 'shop' && shop.membershipTier"))
assert(block.indexOf("subjectKind === 'shop' && shop.membershipTier") < block.indexOf('{verificationOwnerId ? <PublicOwnerVerificationBadge'))
assert(block.indexOf('{verificationOwnerId ? <PublicOwnerVerificationBadge') < block.indexOf('{ratingDisplay ??'))
const page = read('components/shops/shop-page.tsx')
assert(page.includes('!resale && <section className={detailStyles.storySection}'))
assert(page.includes('About the Seller'))
assert(!page.includes('Seller Story'))
assert(!page.includes('memberSince={'))
assert(page.includes('aria-expanded={reviewsExpanded}') && page.includes('aria-expanded={storyExpanded}'))
assert(page.includes('showReplies={!resale} shopIdentity={resale ? undefined'))
assert(page.includes('<ReviewListSkeleton />') && !page.includes('Loading reviews...'))
assert(page.includes('ratingLoadingBar'))
const css = read('components/listings/published-listing-card.module.css')
assert(css.includes('.identityFooter > svg { display: none; }'))
assert(css.includes('.identityFooter .identityAvatar { width: 36px;'))
assert(css.includes('.identityFooter .identityText { flex: 1; flex-direction: row;'))
assert(css.includes('justify-content: flex-end; font-size: 11px;'))
console.log('PASS: Market Hero trust order, standalone rating, Shop-only story, disclosure accessibility, mobile identity footer, scoped reviews and skeleton wiring (source contract, not browser)')

// Execute the captured actual reader with a deterministic hook/network harness.
const ts = require('typescript')
const jsx = (type, props) => ({type, props: props || {}})
const mock = () => null
function moduleFrom(path, mocks) {
  const result = ts.transpileModule(read(path), {reportDiagnostics:true, compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES5,esModuleInterop:true}})
  assert.deepEqual(result.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error),[])
  const m={exports:{}}
  new Function('require','module','exports',result.outputText)(name=>{
    if(name.endsWith('.module.css'))return new Proxy({}, {get:(_,k)=>k==='__esModule'?false:String(k)})
    if(Object.hasOwn(mocks,name))return mocks[name]
    throw Error('Unexpected test import '+name)
  },m,m.exports)
  return m.exports
}
const treeNodes=function*(node) {
  if(Array.isArray(node)){for(const child of node)yield*treeNodes(child);return}
  if(node && typeof node==='object' && node.props){yield node;yield*treeNodes(node.props.children)}
}
const nodeText=node=>Array.isArray(node)?node.map(nodeText).join(' '):typeof node==='string'||typeof node==='number'?String(node):node?.props?nodeText(node.props.children):''
async function verifyReader() {
  let effects=[],states=[],slot=0,requests=[],bad=false
  const reset=()=>{slot=0;effects=[]}
  const react={useEffect:fn=>effects.push(fn),useState:initial=>{const k=slot++;if(!(k in states))states[k]=initial;return [states[k],v=>{states[k]=typeof v==='function'?v(states[k]):v}]}}
  const summary={subjectType:'shop_product',subjectId:'listing',averageRating:3.5,reviewCount:2}
  const makeRow=id=>({reviewId:id,subjectType:'shop_product',ratingUnits:7,comment:null,quickTags:[],photoUrls:[],reply:null})
  const api={subscribeReviewChanges:()=>()=>{},getPublicReviews:async input=>{
    requests.push(input)
    if(bad)return {summary:{...summary,subjectId:'other'},reviews:[],nextCursor:null}
    return input.before?{summary,reviews:[makeRow('one'),makeRow('two')],nextCursor:null}:{summary,reviews:[makeRow('one')],nextCursor:{reviewedAt:'2026-11-30',reviewId:'one'}}
  }}
  const {useProductReviews}=moduleFrom('components/reviews/use-product-reviews.ts',{'react':react,'@/lib/reviews-api':api})
  assert.equal(useProductReviews('shop_product','listing').loading,true)
  effects.forEach(fn=>fn());await new Promise(resolve=>setImmediate(resolve))
  reset();let result=useProductReviews('shop_product','listing')
  assert.equal(result.loading,false);assert.equal(result.summary.averageRating,3.5);assert.equal(result.reviews.length,2)
  assert.equal(result.reviews[0].comment,null);assert.equal(result.reviews[0].quickTags.length,0)
  assert.equal(requests.length,2);assert.equal(requests[1].before.reviewId,'one');assert(requests.every(r=>r.subjectType==='shop_product' && r.subjectId==='listing'))
  bad=true;states=[];reset();useProductReviews('shop_product','listing');effects.forEach(fn=>fn());await new Promise(resolve=>setImmediate(resolve));reset();result=useProductReviews('shop_product','listing');assert.equal(result.loading,false);assert.match(result.error,/identity mismatch/);assert.equal(result.reviews.length,0)
  console.log('PASS: actual product reader, scoped cursor pagination, duplicate prevention, rating-only rows and mismatched identity rejection (mock HTTP)')
}
verifyReader().catch(error=>{console.error(error);process.exitCode=1})
