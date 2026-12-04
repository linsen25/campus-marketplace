const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')
const composer = read('components/home/review-composer.tsx')
const detail = read('components/home/order-history-detail.tsx')
const api = read('pages/api/orders/[orderId]/review.ts')
const migration = read(
  'supabase/migrations/20261127010426_rating_review_comment_200_limit.sql'
)

assert.match(composer, /ReviewOrderSummary/)
// The approved wizard replaces the old summary card with an order header
// and a subject-specific avatar/name. Verify the rendered context, not a CSS name.
assert.match(
  composer,
  /<h3\s+id="review-composer-title">\{localExample \? 'Review example' : `#\$\{order\.id\.slice\(0, 8\)\.toUpperCase\(\)\}`\}<\/h3>/
)
assert.match(
  composer,
  /<span className=\{styles\.completed\}>Completed<\/span>/
)
assert.match(
  composer,
  /const name = product \? order\.title : seller \? order\.sellerName : order\.shopName \|\| order\.sellerName/
)
assert.match(
  composer,
  /const image = product \? order\.imageUrl : seller \? \(localExample \? localExample\.sellerAvatarUrl : sellerAvatar\?\.sellerId === sellerId \? sellerAvatar\?\.url : null\) : order\.shopLogo/
)
// The Welcome example is explicitly isolated from actual order submission.
assert.match(composer, /if \(localExample && \(!orderId\.startsWith\('welcome-demo-'\) \|\| order\.id !== orderId\)\)\s*throw new Error/)
assert.match(composer, /if \(localExample \|\| !seller \|\| !sellerId\) return/)
assert.match(composer, /if \(localExample\) \{\s*\/\/ The same rating[\s\S]*?for \(const item of steps\) onSubmitted\(item\.subjectType\)\s*onClose\(\)\s*return\s*\}\s*if \(hasPhotoStep\)/)
assert.match(composer, /\/api\/reviews\/seller-avatar\?id=/)
assert.match(composer, /failedImage !== image/)
assert.match(detail, /sellerId: order\.sellerId/)
assert.match(
  detail,
  /seller-avatar\?id=\$\{encodeURIComponent\(\s*order\.sellerId\s*\)\}&kind=shop/
)
assert.match(detail, /shopLogoUrl\?: string \| null/)
assert.match(detail, /setShopLogo\(result\.shopLogoUrl\)/)
assert.doesNotMatch(detail, /readPublicShopListing\(order\.listingId/)
const avatarApi = read('pages/api/reviews/seller-avatar.ts')
assert.match(avatarApi, /const client = createMarketplaceClient\(\{ req, res \}\)/)
assert.match(avatarApi, /await requireMarketplaceUser\(client\)\s*const seller = await getPublicSeller\(client, id\.toLowerCase\(\)\)/)
assert.match(avatarApi, /kind !== undefined && kind !== 'shop'/)
assert.match(avatarApi, /getPublicShop\(client, seller\.username, \{/)
assert.match(
  avatarApi,
  /\/api\/shop\/logo-image\/\$\{encodeURIComponent\(\s*publicShop\.shop\.username\s*\)\}/
)
assert.match(
  avatarApi,
  /publicShop\.shop\.sellerProfileId === seller\.identifier/
)
assert.match(avatarApi, /shopLogoUrl/)
assert.match(composer, /<img className=\{styles\.avatar\} src=\{image\}/)
assert.match(composer, /<p>\{name\}<\/p>/)
assert.match(
  composer,
  /sections\.filter\(\(section\) => section\.eligibility\?\.eligible && !section\.eligibility\.alreadyReviewed\)/
)
assert.match(
  composer,
  /if \(saved\.current\.has\(item\.subjectType\)\) continue/
)
assert.match(
  composer,
  /await submitOrderReview\(\{ orderId, subjectType: item\.subjectType, \.\.\.payload, actionId: command\.id \}\)/
)
assert.match(composer, /ReviewViewer/)
assert.match(composer, /reviewView: true/)
assert.match(composer, /ExperienceRating/)
assert.match(composer, /precision=\{0\.5\}/)
assert.match(composer, /insertedTagText/)
assert.match(composer, /lastIndexOf\(inserted\)/)
assert.match(composer, /<Rating/)
assert.match(composer, /reviewTagChoices/)
assert.match(composer, /submittedSubjects/)
assert.match(composer, /REVIEW_COMMENT_MAX_LENGTH/)
assert.match(
  detail,
  /<ReviewViewer\s+orderId=\{order\.id\}\s+reviews=\{saved\.reviews\}/
)
assert.match(detail, /loadingReviews/)
assert.match(detail, /order\.buyerId === userId/)
assert.match(api, /REVIEW_COMMENT_MAX_LENGTH/)
assert.match(migration, /char_length\(v_comment\) > 200/)
assert.match(migration, /reviews_comment_200_check/)
assert.match(migration, /review_commands_comment_200_check/)

console.log(
  'PASS Review Phase 1 UI contract: buyer-only History dialog, saved-review viewer, tag/comment separation, and 200-character enforcement.'
)
