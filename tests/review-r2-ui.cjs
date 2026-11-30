const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')
const composer = read('components/home/review-composer.tsx')
const orders = read('components/home/formal-orders.tsx')
const detail = read('components/home/order-history-detail.tsx')
const api = read('pages/api/orders/[orderId]/review.ts')

assert.match(composer, /EmojiRatingInput/)
assert.match(composer, /ExperienceRating/)
assert.match(composer, /precision=\{0\.5\}/)
assert.match(composer, /Math\.round\(next \* 2\)/)
assert.match(composer, /ReviewQuickTags/)
assert.match(composer, /crypto\.randomUUID/)
assert.match(composer, /DialogCloseButton/)
assert.match(composer, /FadingDialog/)
assert.match(composer, /Your review will be public and cannot be edited\./)
assert.match(orders, /History filter/)
assert.match(orders, /to-review/)
assert.match(orders, /getReviewEligibility/)
// Rate Order is the approved replacement for Leave a Review.
// Keep the actual eligibility gate and activation path under test.
assert.match(
  detail,
  /const canReview =\s*order\.buyerId === userId &&\s*order\.lifecycle === 'completed' &&\s*order\.paymentStatus !== 'refunded'/
)
assert.match(
  detail,
  /state\?\.\[item\.subjectType\]\?\.eligible && !isReviewed\(item\.subjectType\)/
)
assert.match(
  detail,
  /\{eligible && \(\s*<ShiningButton[\s\S]*?onClick=\{\(\) => setOpen\(true\)\}[\s\S]*?>\s*Rate Order\s*<\/ShiningButton>/
)
assert.match(
  detail,
  /\{open && !reviewed && \(\s*<ReviewComposer\s+orderId=\{order\.id\}/
)
assert.match(orders, /canRate\(value\) \? 'View & Rate Order' : 'View History'/)
assert.match(
  orders,
  /onGoToReview=\{\(\) => navigate\(order\.id, 'history', true\)\}/
)
assert.match(orders, /autoRate=\{router\.query\.rateOrder === order\.id\}/)
assert.match(detail, /order\.buyerId === userId/)
assert.match(api, /requireMarketplaceUser/)
assert.match(api, /requireSameOriginWrite/)
assert.match(api, /marketplace_review_eligibility/)
assert.match(api, /marketplace_submit_order_review/)
assert.doesNotMatch(api, /sellerId|shopId|listingId/)

console.log(
  'PASS R2 review UI/API static contract: buyer-only controls, subject-scoped RPC, idempotent submit, and no client target IDs.'
)
