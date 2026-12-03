const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const read = p => fs.readFileSync(p, 'utf8')
let slots = [], cursor = 0, sent = [], saved = [], reject = false
const jsx = (type, props) => ({ type, props: props || {} })
const hooks = {
  useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = initial; return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v }] },
  useRef(initial) { const i = cursor++; if (!(i in slots)) slots[i] = {current:initial}; return slots[i] },
  useEffect() {},
}
const btn = 'ShiningButton', avatar = 'UserAvatar'
const mocks = {
  react: hooks, 'react/jsx-runtime': {jsx, jsxs:jsx, Fragment:'Fragment'},
  'lucide-react': new Proxy({}, {get:(_,k)=>String(k)}),
  '@/components/animata/button/shining-button': {__esModule:true,default:btn},
  '@/components/ui/user-avatar': {UserAvatar:avatar},
  '@/components/shops/report-shop-action': {ReportAction:'ReportAction'},
  '@/components/ui/fading-dialog': {FadingDialog:'FadingDialog'},
  '@/components/ui/rating-02': {Rating02Expression:'Rating02Expression'},
  '@/lib/reviews-api': {submitReviewReply:async (id,reply) => {sent.push([id,reply]); if(reject) throw Error('Test failure'); return {reply,repliedAt:'2026-11-30T00:00:00Z'}}},
}
for (const filename of ['components/reviews/review-card.tsx', 'components/ui/rating-02.tsx']) {
 const result = ts.transpileModule(read(filename), {fileName: filename, reportDiagnostics: true, compilerOptions: {module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES5}})
 const errors = (result.diagnostics || []).filter(d => d.category === ts.DiagnosticCategory.Error)
 assert.equal(errors.length, 0, errors.map(d => ts.flattenDiagnosticMessageText(d.messageText, '\n')).join('\n'))
}
const source = read('components/reviews/review-card.tsx')
const moduleObj = {exports:{}}
new Function('require','module','exports',ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2020,esModuleInterop:true}}).outputText)(name=>name.endsWith('.module.css')?{__esModule:true,default:new Proxy({}, {get:(_,k)=>String(k)})}:mocks[name] ?? require(name),moduleObj,moduleObj.exports)
const {ReviewCard} = moduleObj.exports
const review = {reviewId:'r1',subjectType:'shop',reviewerName:'Buyer',reviewerAvatarUrl:'/api/profile/avatar/example?v=example',ratingUnits:7,quickTags:['Fair Service'],comment:'good',reviewedAt:'2026-11-30T00:00:00Z',photoUrls:['/api/reviews/photos/one'],reply:null}
const props = {review, ownerMode:true,shopWorkspace:true,actionVariant:'green',onReply:r=>saved.push(r)}
function render(p=props) {cursor=0;return ReviewCard(p)}
function nodes(tree) { if(Array.isArray(tree)) return tree.flatMap(nodes); if(!tree || typeof tree!=='object') return []; return [tree,...nodes(tree.props?.children)] }
const get = (tree, pred) => nodes(tree).find(pred)
const text = (tree) => Array.isArray(tree)?tree.map(text).join(''):tree&&typeof tree==='object'?text(tree.props?.children):typeof tree==='string'?tree:''
const input = tree=>get(tree,n=>n.type==='textarea')
const submit = tree=>get(tree,n=>n.type===btn && text(n)==='Reply')
async function main(){
 const shopProps={...props,shopIdentity:{name:'Actual Shop',image:'/api/shop/logo-image/example'}}
 let tree=render(shopProps);assert(input(tree));assert(submit(tree).props.disabled);assert.equal(submit(tree).props.variant,'green');assert.equal(get(tree,n=>n.type===avatar).props.image,review.reviewerAvatarUrl)
 assert(nodes(tree).some(n=>n.type===avatar && n.props.image==='/api/shop/logo-image/example'));assert(text(tree).includes('Actual Shop'));assert(text(tree).includes('Shop reply'))
 assert(!get(tree,n=>n.props['aria-label']==='Collapse reply'));assert.equal(nodes(tree).filter(n=>n.type===btn && text(n)==='Reply').length,1)
 const ratingRow=get(tree,n=>n.props.className==='ratingRow');assert(ratingRow);assert.equal(get(ratingRow,n=>n.type==='ReportAction').props.kind,'review');assert.equal(get(ratingRow,n=>n.type==='ReportAction').props.targetId,review.reviewId);assert(!submit(ratingRow));assert.equal(get(tree,n=>n.type==='Rating02Expression').props.animated,true)
 slots=[];tree=render({...shopProps,review:{...review,photoUrls:[],comment:'',quickTags:[]}});assert(input(tree));assert(!get(tree,n=>n.props.className==='photos'))
 slots=[];tree=render(shopProps);const photo=get(tree,n=>n.props['aria-label']==='Open review photo 1');assert(photo);photo.props.onClick();tree=render(shopProps);assert(get(tree,n=>n.type==='FadingDialog'));get(tree,n=>n.props['aria-label']==='Close preview').props.onClick()
 tree=render(shopProps);input(tree).props.onChange({target:{value:'Thank you'}});tree=render(shopProps)
 reject=true;submit(tree).props.onClick();await new Promise(resolve=>setImmediate(resolve));tree=render(shopProps);assert.equal(input(tree).props.value,'Thank you');assert(text(tree).includes('Test failure'))
 reject=false;submit(tree).props.onClick();await new Promise(resolve=>setImmediate(resolve));tree=render(shopProps);assert(!input(tree));assert(!submit(tree));assert(text(tree).includes('Shop reply'));assert(text(tree).includes('Thank you'));assert.equal(saved.length,1);assert.deepEqual(sent,[['r1','Thank you'],['r1','Thank you']])
 slots=[];tree=render({...shopProps,showReplies:false});assert(!input(tree));assert(!submit(tree))
 slots=[];tree=render({review:{...review,canReply:true}});assert(input(tree));assert.equal(get(tree,n=>n.type==='Rating02Expression').props.animated,false)
 slots=[];tree=render({review:{...review,reply:{reply:'Existing reply',repliedAt:review.reviewedAt}},showReplies:true});assert(text(tree).includes('Existing reply'));assert(!input(tree))
 const ws=read('components/shops/shop-reviews-workspace.tsx'), css=read('components/shops/shop-reviews-workspace.module.css'), cardCss=read('components/reviews/review-card.module.css'), history=read('components/home/order-history-detail.tsx')
 assert(ws.includes('variant="green" widthMode="intrinsic" href={shopPath(username)}'));assert(ws.includes('shopIdentity={{name:shop.name,image:image || undefined}} onReply='));assert(css.includes('--uu-segment-accent:var(--color-shop-green'));assert(ws.includes('return <ShopReviewsSkeleton/>'));assert(ws.includes('<Skeleton'));assert(!ws.includes('Loading reviews...'));assert(!source.includes('setReplyOpen'));assert(cardCss.includes('background:linear-gradient(110deg,rgba(15,15,18,.69),rgba(19,20,22,.81))'));assert(cardCss.includes('.report:hover { background:#dc2626; color:#fff;'));assert(cardCss.includes('calc((100% - 16px) / 3)'));assert(history.includes('{!reviewed && saved?.orderId === order.id && saved.reviews.length > 0 && ('));assert(history.includes('{!reviewed && viewingReviews && saved?.orderId === order.id && ('));assert(history.includes('{open && !reviewed && ('))
 let reduced=false
 const expressionModule={exports:{}}
 new Function('require','module','exports',ts.transpileModule(read('components/ui/rating-02.tsx'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2020,esModuleInterop:true}}).outputText)(name=>name==='motion/react'?{motion:{img:'motion.img'},useReducedMotion:()=>reduced}:mocks[name]??require(name),expressionModule,expressionModule.exports)
 const expression=expressionModule.exports.Rating02Expression
 const animated=expression({value:3.5,animated:true});assert.equal(animated.type,'motion.img');assert.deepEqual(animated.props.animate.y,[0,-5,0]);assert.equal(animated.props.transition.repeat,Infinity);assert.equal(animated.props.transition.duration,2.6);assert.equal(animated.props.alt,'Good')
 assert.equal(expression({value:3.5}).type,'img');reduced=true;assert.equal(expression({value:3.5,animated:true}).type,'img');assert.equal(expression({value:3.5,animated:true}).props.src,animated.props.src)
 console.log('PASS: default reply editor, actual shop identity, failure retry and saved reply, photo preview, scoped layout and skeleton contracts (not browser/live API)')
}
main().catch(e=>{console.error(e);process.exitCode=1})
