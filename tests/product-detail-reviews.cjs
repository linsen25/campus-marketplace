const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = (relativePath) =>
  fs.readFileSync(path.join(root, relativePath), 'utf8')

const reviews = read('components/reviews/product-reviews.tsx')
const hook = read('components/reviews/use-product-reviews.ts')
const listingCard = read('components/listings/published-listing-card.tsx')
const messagePreview = read('components/home/messages-listing-preview.tsx')
const api = read('lib/reviews-api.ts')

assert.match(
  reviews,
  /listing\.listingChannel === 'shop' \? 'shop_product' : 'resale_product'/
)
assert.match(reviews, /useProductReviews\(subjectType, listing\.id\)/)
assert.match(reviews, /<RatingStars/)
assert.match(reviews, /<ReviewCard key=\{review\.reviewId\} review=\{review\}/)
assert.match(reviews, /<ReviewListSkeleton\s*\/>/)
assert.match(reviews, /useProductReviews\('shop_product', listing\.id\)/)
assert.match(reviews, /<FadingDialog/)
assert.match(reviews, /<ProductReviewContent data=\{data\}/)
assert.match(hook, /before: result\.nextCursor/)
assert.match(hook, /result\.summary\.subjectId !== listingId/)
assert.match(read('components/listings/published-listing-details.tsx'), /shopProduct && <ShopProductReviewEntry listing=\{listing\}/)
assert.match(hook, /Unable to load product reviews\./)
assert.match(
  hook,
  /getPublicReviews\(\{ subjectType, subjectId: listingId, limit: 10 \}\)/
)
assert.match(api, /\/api\/reviews/)
// Public Market cards deliberately stay compact. Reviews belong in an explicit
// product-detail surface, not in the ordinary browsing card.
assert.doesNotMatch(listingCard, /ProductReviews/)
assert.match(
  messagePreview,
  /import \{ ProductReviews \} from '@\/components\/reviews\/product-reviews'/
)
assert.match(messagePreview, /<ProductReviews listing=\{listing\.live\} \/>/)
assert.doesNotMatch(reviews, /sellerId|shopId/)

console.log(
  'PASS Product Detail Reviews: listing-scoped subject mapping, public API hook, reused RatingStars/ReviewCard, and loading/error states.'
)
