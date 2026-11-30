const assert = require('node:assert/strict')
const fs = require('node:fs')

const modal = fs.readFileSync(
  'components/shops/shop-initial-setup-modal.tsx',
  'utf8'
)
const preview = fs.readFileSync(
  'components/shops/shop-storefront-preview.tsx',
  'utf8'
)
const modalStyles = fs.readFileSync(
  'components/shops/shop-initial-setup-modal.module.css',
  'utf8'
)
const previewStyles = fs.readFileSync(
  'components/shops/shop-storefront-preview.module.css',
  'utf8'
)
const home = fs.readFileSync(
  'components/home/animated-sidebar-demo.tsx',
  'utf8'
)

assert.match(modal, /ShopCardPresentation/)
assert.match(modal, /ShopStorefrontPreview/)
assert.match(modal, /aria-label="5\.0 out of 5 stars"/)
assert.match(modal, /Array\.from\(\{ length: 5 \}/)
assert.doesNotMatch(modal, /No reviews yet/)
assert.match(modal, /emailVerified,/)
assert.match(modal, /uwoVerified,/)
assert.match(modal, /membershipTier,/)

assert.match(preview, /Contact Shop/)
assert.match(preview, /Report Shop/)
assert.match(preview, /Products \(0\)/)
assert.match(preview, /Reviews \(0\)/)
assert.match(preview, /No products yet/)
assert.match(preview, /disabled=\{true\}/)
assert.doesNotMatch(preview, /fetch\(|router\.|\/api\//)

assert.match(modalStyles, /width: min\(100%, 308px\)/)
assert.match(
  modalStyles,
  /grid-template-columns: minmax\(270px, 0\.68fr\) minmax\(0, 1\.32fr\)/
)
assert.match(modalStyles, /@media \(max-width: 880px\)/)
assert.match(modalStyles, /background: transparent;/)
assert.match(previewStyles, /width: clamp\(104px, 10vw, 112px\)/)
assert.match(previewStyles, /flex: 2 1 220px/)
assert.match(previewStyles, /flex: 1 1 110px/)

assert.match(home, /const setupEmailVerified/)
assert.match(
  home,
  /const setupUwoVerified = seller\?\.uwoEmailVerified === true/
)
assert.match(home, /const setupMembershipTier/)
assert.match(home, /emailVerified=\{setupEmailVerified\}/)
assert.match(home, /uwoVerified=\{setupUwoVerified\}/)
assert.match(home, /membershipTier=\{setupMembershipTier\}/)

console.log(
  'PASS Shop Setup Preview V2 contract: live form data, server projections, and preview-only storefront actions are wired.'
)
