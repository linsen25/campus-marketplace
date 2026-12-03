const assert = require('node:assert/strict')
const fs = require('node:fs')
const read = name => fs.readFileSync(name, 'utf8')
const skeleton = read('components/ui/data-loading-skeletons.tsx')
assert.match(skeleton, /import \{ Skeleton \} from/)
assert.match(skeleton, /card\.shopCard/)
assert.match(skeleton, /aria-label=\{label\}/)
const market = read('components/listings/market-layout.tsx')
assert.match(market, /listingPending && !items\.length && \([\s\S]*?<ListingSkeletonGrid/)
assert.match(market, /shopSearchStatus === 'loading' && <ListingSkeletonGrid/)
assert.match(read('components/shops/shop-products.tsx'), /result\.status === 'loading' && \([\s\S]*?<ListingSkeletonGrid/)
const checks = {
  "components/shops/shop-directory-workspace.tsx": [
    "ShopCardLoadingGrid"
  ],
  "components/shops/shop-favorites.tsx": [
    "ShopCardLoadingGrid"
  ],
  "pages/listings/[id].tsx": [
    "ListingDetailLoading"
  ],
  "components/home/resale-preferences.tsx": [
    "LoadingFields"
  ],
  "components/home/resale-public-identity.tsx": [
    "LoadingLine",
    "LoadingFields"
  ],
  "components/home/profile-channel-summary.tsx": [
    "LoadingLine",
    "ProfileSummaryLoading"
  ],
  "components/shops/shop-settings.tsx": [
    "LoadingLine"
  ],
  "components/shops/shop-membership-settings.tsx": [
    "loadingValue()"
  ],
  "components/shops/shop-inventory-dialog.tsx": [
    "LoadingLine"
  ],
  "components/shops/shop-costs-manager.tsx": [
    "LoadingLine"
  ],
  "components/shops/shop-membership-access.tsx": [
    "LoadingFields"
  ],
  "components/home/animated-sidebar-demo.tsx": [
    "LoadingFields"
  ],
  "components/home/uwo-email-verification.tsx": [
    "LoadingLine"
  ],
  "components/home/order-current-step.tsx": [
    "LoadingLine",
    "LoadingFields"
  ],
  "components/home/order-exchange-verification.tsx": [
    "LoadingLine"
  ],
  "components/home/order-flow-cancellation.tsx": [
    "LoadingLine"
  ],
  "components/home/offer-ui.tsx": [
    "LoadingLine"
  ],
  "components/payments/stripe-order-payment.tsx": [
    "LoadingFields"
  ],
  "components/home/formal-v2-order-detail.tsx": [
    "LoadingLine"
  ]
}
for (const [file, names] of Object.entries(checks)) {
  const source = read(file)
  for (const name of names) assert.ok(source.includes(name), `${file}: ${name}`)
  assert.doesNotMatch(source, /(?:>Loading[^<{]*\.\.\.<|['"]Loading\.\.\.['"])/)
}
const prefs = read('components/home/resale-preferences.tsx')
assert.match(prefs, /reading \? <LoadingFields[\s\S]*?loadedOwner === owner/)
assert.match(prefs, /if \(locked \|\| !owner\) return/)
assert.match(read('components/home/order-current-step.tsx'), /stage === 'loading' && !flow\.error/)
assert.match(read('components/shops/shop-favorites.tsx'), /result\.loading && !result\.data\?\.shops\.length/)
console.log('PASS: shared skeletons, unchanged Shop/Resale product grid, scoped loading, no fake preferences, existing guards and error branches (source contract)')
