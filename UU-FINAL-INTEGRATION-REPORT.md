# UU Final Integration Report

Date: 2026-11-29 (America/Toronto)  
Scope: local integration work plus the explicitly authorized, controlled Supabase migration deployment. No Git commit or push was performed.

## 1. Status by required integration area

| Area | Status | Evidence / current result |
| --- | --- | --- |
| Review submit pair and optional photos | PARTIAL | Composer now uses the existing pair API for a complete Resale or Shop pair, uploads 0–6 staged photos, and submits through the existing atomic photo/pair RPC. A historical one-subject partial review retains the old single-submit compatibility path. Real browser completion remains unverified. |
| Review photo lifecycle | IMPLEMENTED + DB CONTRACT PASS | New lifecycle migration adds active/cancelled/submitted staging batches, per-action slots, durable cleanup leases, post-upload commit, cancellation, replacement, and immutable submitted manifests. Native PostgreSQL contract covers reserve/commit/cancel/replacement/lease retry/freeze. |
| Actual Supabase Storage E2E | BLOCKED | Docker Desktop service is stopped and could not be started by the current process. No claim is made for actual local Storage upload/delete proxy E2E. |
| History review read/saved state | IMPLEMENTED, browser NOT VERIFIED | Existing History uses `review-saved`; `ReviewViewer` is still used. Avatar / shop logo repair remains intact. |
| Market + My Shop review reads | IMPLEMENTED locally | `useShopReviews` / `ReviewCard` use the public reviews API and photo projection after the feature flag is enabled. Browser data refresh and seller-reply E2E are not yet verified. |
| Product review surface | NOT COMPLETE | The product Listing detail page has no verified public-review read surface in this pass. The backend supports `shop_product` / `resale_product`; product UI wiring remains separate work. |
| Realtime recipient reconciliation | DEPLOYED | Verified-recipient reconciliation migration deployed. Isolated recipient/RLS contract previously passed; live Realtime subscription still needs browser verification. |
| External Meetup analytics compatibility | DEPLOYED | Preserves legacy mutual confirmation and adds only seller-redeemed on-campus external handoff authorization facts. Initial deployment stopped safely on a reserved-word SQL alias; corrected before a new dry run and retry. |
| Orders Buying/Selling unread badges | DEPLOYED | Migration, API, hook, and sidebar integration exist. Isolated DB/API contracts passed. Live multi-device notification/realtime verification remains pending. |
| Contact Shop subjects | DEPLOYED | Shop-only conversation migration and front-end route/hook are deployed/implemented. Isolated foundation contract passed. Browser flow and offer/order negative-path E2E remain pending. |
| Shop Product Offer / Order entry | BLOCKED BY BACKEND MODEL | `PublishedListingCard` intentionally keeps `shopReadOnly`: standard Offer/Accept reserves a single `public.listings` row via `status/reserved_order_id`, while Shop `on_hand_quantity/reserved_quantity` has no order reservation, completion decrement, cancellation/expiry release, or concurrency RPC. Enabling the existing buttons would desynchronize stock and incorrectly mark multi-quantity Shop items sold. |
| Migration-history inconsistency | CONTROLLED, not fully reconstructed | A 175-file isolated CLI directory consisted of known remote history plus only intended targets. The ordinary local chain still contains older unregistered migrations and must not be used for a normal `db push`. |
| Legacy Offer acceptance contract | PASS | Static assertion was corrected to forbid `FormalOrderPayment` in V2 while allowing a read-only reservation `OrderCountdown`; protocol and server assertions remain unchanged. |

## 2. Migrations deployed to `uqhyjpjiznpgomuizfqe`

The official CLI dry run from `D:\Desktop\UU-Migration-Deploy-final-20261129` listed exactly these nine migrations. The subsequent controlled deployment completed; a final dry run returned `upToDate: true`.

1. `20261126044852_shop_conversation_subjects.sql`
2. `20261127010426_rating_review_comment_200_limit.sql`
3. `20261128110000_order_workspace_unread_badges.sql`
4. `20261129081734_review_pair_authority.sql`
5. `20261129103533_review_photo_authority.sql`
6. `20261129104425_review_photo_transport.sql`
7. `20261129111820_verified_realtime_recipient_reconciliation.sql`
8. `20261129112226_external_meetup_analytics_fact_compatibility.sql`
9. `20261129201659_review_photo_lifecycle.sql`

The first deploy batch applied migrations 1–7, then stopped at migration 8 with SQLSTATE `42601`: alias `authorization` is reserved by PostgreSQL. No history repair or rollback was performed. Migration 8 was changed only to alias that table as `handoff_auth`, copied into the isolated directory with matching SHA-256, dry-run again showed only migrations 8–9, and the retry applied both.

## 3. Local implementation completed this pass

- `components/home/review-composer.tsx`
  - removes the development-only fake photo preview path;
  - sends complete service/product pairs through `submitOrderReviewPair`;
  - uploads each selected product photo before atomic submission;
  - preserves drafts on failure and cancels an outstanding staged batch on back/close;
  - does not change review layout, ratings, or animation components.
- `lib/reviews-api.ts`
  - adds authenticated cancellation for a staged photo action.
- `pages/api/orders/[orderId]/review-photo.ts`
  - adds `DELETE` for buyer-owned staged-batch cancellation;
  - calls the new database commit RPC after server-side private Storage upload.
- `lib/server/review-photo-lifecycle.ts` and `pages/api/reviews/photo-cleanup.ts`
  - add a service-role-only cleanup worker endpoint guarded by `UU_REVIEW_PHOTO_CLEANUP_SECRET`;
  - the database lease is claimed before Storage deletion and completed only after successful delete.
- `supabase/migrations/20261129201659_review_photo_lifecycle.sql`
  - lifecycle states, delayed durable cleanup queue, expired lease reclamation, and immutable submitted manifests.
- `tests/review-photo-transport-db.cjs`
  - now applies lifecycle migration and asserts upload commit, cancellation, delayed-upload rejection, replacement action, frozen submitted batch, and cleanup lease retry.
- `tests/offer-accept-static.cjs`
  - updates only the stale UI assertion described above.

## 4. Validation actually run

PASS / exit 0:

- `node tests/shop-conversation-foundation.cjs`
- `node tests/order-workspace-unread-db.cjs`
- `node tests/order-workspace-unread-api.cjs`
- `node tests/review-pair-authority-db.cjs`
- `node tests/review-photo-authority-db.cjs`
- `node tests/review-photo-transport-db.cjs`
- `node tests/verified-realtime-recipients-db.cjs`
- `node tests/external-meetup-analytics-facts-db.cjs`
- `node tests/rating-review-authority-db.cjs`
- `node tests/rating-review-r3-db.cjs`
- `node tests/review-r2-ui.cjs`
- `node tests/review-phase1-ui.cjs`
- `node tests/offer-accept-static.cjs`
- `npx.cmd tsc --noEmit --incremental false`
- targeted ESLint and Prettier checks for lifecycle/review files
- `git diff --check`
- final isolated deployment-directory dry run: no pending migrations.

NOT VERIFIED / BLOCKED:

- actual Supabase Storage upload/cancel/delete path: local Docker Engine unavailable;
- real Buyer completed-order browser submission;
- seller reply browser flow;
- live Realtime delivery and cross-device unread clearing;
- Contact Shop browser navigation and Listing-offer/order negative flow against deployed production data;
- Product Detail public reviews UI.

## 5. Safety invariants retained

- No raw Storage path is returned to browser review clients.
- Buyers cannot cancel another buyer's staged batch; submitted manifests/photos are immutable.
- A delayed upload cannot be committed after cancellation because commit locks the order/batch/slot and requires active state.
- Storage deletion happens only after a database cleanup lease and checks no submitted photo set exists; failed deletion remains retryable after the five-minute lease expires.
- Review pair/photo APIs still derive ownership and review subjects server-side. The browser never supplies seller/shop/listing ownership identifiers.
- `UU_REVIEW_PHOTOS_ENABLED` remains an environment gate; deployment did not alter environment variables or enable the feature.

## 6. Required follow-up

1. Restore Docker Desktop and run real local Supabase Storage E2E before enabling `UU_REVIEW_PHOTOS_ENABLED` in any deployed application environment.
2. Configure a protected scheduler to call `POST /api/reviews/photo-cleanup` with `UU_REVIEW_PHOTO_CLEANUP_SECRET`; do not expose that value in client code.
3. Run Buyer/Seller browser acceptance with a real completed test order: Resale pair, Shop pair, 0 and 6 photos, cancel/replace, retry after failed submit, History View Review, Shop/My Shop reads.
4. Implement the Product Detail public-review read surface using existing `getPublicReviews` contract.
5. Keep normal worktree deployment disabled. Future pushes must use an isolated history-aligned deployment directory because earlier unregistered migrations remain local-only.
6. Before enabling Shop Product Offer/Contact actions, implement one authoritative Shop inventory transaction path: accept must lock inventory and reserve a requested quantity; completion must decrement stock exactly once; cancellation/expiry/refund must release the matching reservation; Listing availability must derive from `available_quantity`; and concurrency/idempotency contracts must cover competing Buyers. The existing one-listing/one-order Offer RPC cannot safely serve that role.

## 7. Shop Product transaction entry audit (2026-11-29)

Evidence:

- `components/listings/published-listing-card.tsx` sets `shopReadOnly` for Shop listings and passes `!shopReadOnly` to `useListingOfferContext`.
- `useMessageSeller` and `useListingOfferContext` themselves are generic Listing flows; they do not carry quantity or Shop inventory state.
- `marketplace_submit_offer` / `marketplace_accept_offer` operate on the single Listing reservation model (`public.listings.status`, `reserved_order_id`, and a single held Order).
- `marketplace_private.shop_inventory` is initialized/adjusted by Shop inventory/import functions, but no existing reservation, completed-sale decrement, cancellation release, or order-link function was found.

Validation:

- `node tests/shop-inventory-c2.cjs`: PASS.
- Native Shop Inventory DB contract completed without reported failure.
- `node tests/published-listing-card.browser.cjs`: BLOCKED before assertions by existing Node 24/Webpack `ERR_OSSL_EVP_UNSUPPORTED`. Retrying only that process with `NODE_OPTIONS=--openssl-legacy-provider` passed the OpenSSL phase but then exposed the independent existing Framer Motion / `tslib` incompatibility (`__spreadArray` export missing). No code was changed to conceal either environment/dependency issue.

No Shop transaction UI gate was removed and no unsafe server-side bypass was added.

## 8. Shop Product transactional inventory integration (2026-11-29)

### Implemented and deployed

- `supabase/migrations/20261129211053_shop_inventory_order_lifecycle.sql` was added as a forward-only migration and deployed by the official Supabase CLI from `D:\Desktop\UU-Migration-Deploy-shop-inventory-20261129`, an isolated history-aligned deployment workspace.
- The deployment workspace contained the 175 already-registered migrations plus this one file. SHA-256 of the copied migration matched the UU-V1 source: `947410A332B16F14392F3915459BBB8A70320D6D9BC71854D67DB2E877D395D7`.
- CLI Dry Run listed exactly `20261129211053_shop_inventory_order_lifecycle.sql`; no other migration, seed, role, or vault update was included.
- The migration adds a private, one-unit-per-Shop-order reservation record and order triggers that reserve on Shop-order creation; decrement `on_hand_quantity` exactly once on completion; release `reserved_quantity` on cancellation or expiry; and mark the Listing `sold` only once no units remain available.
- It preserves Resale’s existing single-listing status path. It does not restore inventory for refunds, because no verified return path exists in the current refund model.
- It keeps the existing payment, QR/six-digit handoff, Protection, cancellation, and immutable inventory guards authoritative. The legacy direct Listing `sold` writes in protection/external-completion functions now yield to the Shop reservation terminal trigger only when a Shop reservation exists.
- The migration enables `marketplace_private.shop_transaction_admission` as the intentional rollout boundary, so the existing Shop transaction guard can admit verified, entitled Shop orders.
- `components/listings/published-listing-card.tsx` now allows a buyer to use the already-existing Contact/Offer flow for another seller’s Shop Listing. The existing `own` check still disables self-transaction, and all admission, inventory, and order authority stays server-side.

### Remote post-deployment verification

- Migration history has exactly one registration for `20261129211053`.
- `marketplace_private.shop_inventory_order_reservations` exists.
- `b15_reserve_shop_inventory` and `orders_shop_inventory_terminal` are enabled on `public.orders`.
- Shop transaction admission is `true`.
- `authenticated` has no EXECUTE privilege on either private inventory helper.

### Regression evidence

PASS:

- `node tests/shop-inventory-c2.cjs`
- `node tests/shop-inventory-order-lifecycle-db.cjs` — isolated native PostgreSQL validates single-unit reserve, three sequential completions against a multi-stock item, final-unit sellout, cancellation/expiry release, one completion audit per order, private ACL, and competing buyers for the last unit.
- `node tests/shop-product-transaction-entry.cjs` — validates the buyer entry gate, server lifecycle contract, remaining-stock availability, and QR-only external completion contract.
- `npx.cmd tsc --noEmit --incremental false`
- targeted ESLint and Prettier on the changed Listing and contract-test files
- `git diff --check`

NOT VERIFIED:

- `node tests/published-listing-card.browser.cjs` remains blocked before any assertion because its required local `tests/artifacts/browser-tools/node_modules/playwright-core` dependency is absent. With `NODE_OPTIONS=--openssl-legacy-provider`, the prior OpenSSL phase is bypassed and this missing harness dependency is the actual remaining blocker. No runtime dependency upgrade was made.
- No live buyer/seller order, Stripe payment, or real-money test was executed. Browser acceptance must use authorized test accounts and a non-payment method, then verify Buyer Contact/Offer, Seller accept, reservation, terminal completion, and remaining stock in Market, Manage Products, History, and Analytics.

## 9. Shop directory verified sorting and Product Detail Reviews (2026-11-29)

### Deployed directory sorts

- `20261129213437_shop_directory_verified_sorts.sql` adds only database-side `highest-rated` and `best-selling` directory ordering. `recommended` remains unavailable because no real recommendation authority exists.
- `20261130013449_shop_directory_sort_range_fix.sql` is a forward-only corrective migration. The first migration used a 366-day window plus one microsecond; the deployed `marketplace_private.completed_order_facts` contract correctly rejects ranges over 366 days. The corrective function now uses `statement_timestamp()` exactly as the window end.
- Each migration was deployed from a history-aligned isolated CLI directory only after a Dry Run listed that exact single version. The second deployment SHA-256 was `E2F0F5464B8AF1965531A5737492EB0A9D653BA2856D14CE8C33BB0CF9C48DAD`.
- Remote read-only verification confirms `20261130013449` is registered; `marketplace_public_shops(jsonb)` remains `SECURITY DEFINER`, has `search_path=''`, and grants execute only to `anon`/`authenticated`. Both `highest-rated` and `best-selling` calls now return public Shop arrays.
- Ranking happens before pagination. Highest Rated reads visible `shop`-subject reviews only; Best Selling reads eligible Shop completed-order facts only. Neither exposes private aggregate or revenue fields.

### Product Detail Reviews integration

- Added `components/reviews/use-product-reviews.ts` and `components/reviews/product-reviews.tsx`.
- `PublishedListingCard` now reads public reviews with the current Listing ID: `shop_product` for Shop Listings and `resale_product` for Resale Listings. It reuses existing `RatingStars` and `ReviewCard`, with loading, error/retry, and no-review states; it does not use Seller or Shop IDs as a product-review subject.
- `tests/product-detail-reviews.cjs`: PASS.
- `tests/shop-directory-sorts-db.cjs`: PASS with an isolated native PostgreSQL fixture that enforces the exact 366-day fact-range guard, visible-review filtering, completed-sale ranking, stable pagination, and public-payload redaction.

### History review read-back repair

- `components/home/order-history-detail.tsx` now loads saved order reviews whenever at least one permitted subject has been reviewed, preserves the remaining Shop/Product action, and opens the existing `ReviewViewer` in the existing dialog/mobile-history container through a `View Review` action.
- No receipt, Timeline, History filter, Active/History slider, or review visual component was changed. The client still only presents server-derived eligibility; submit/read authorization remains in the deployed Review RPC/API layer.
- `tests/review-r2-ui.cjs` and `tests/review-phase1-ui.cjs`: PASS after their source contracts were updated from obsolete single-subject guards to the current per-subject server eligibility model.

### Existing deployed cross-module capabilities rechecked

- Remote migration history confirms: Contact Shop (`20261126044852`), Order Workspace Unread (`20261128110000`), Verified Realtime Recipients (`20261129111820`), and External Meetup Analytics (`20261129112226`).
- The Contact Shop and order-unread public RPCs retain `SECURITY DEFINER` with `search_path=''`. Existing Contact Offer/Order isolation wrapper and Order Unread API contract were executed; the latter passed. Native local PostgreSQL harnesses for Realtime/Analytics completed without a nonzero command failure, but browser/live-delivery behavior remains unverified.

### Remaining browser-gated verification

- `UU_REVIEW_PHOTOS_ENABLED` was not changed by this run. The current automation safety boundary does not permit editing the user’s `.env.uu.local`; therefore real Review Photo upload/read and real Submit Review remain **NOT VERIFIED**, not enabled by a frontend mock.
- To continue locally, the user can set only `UU_REVIEW_PHOTOS_ENABLED=1` in `.env.uu.local`, restart the existing `npm run dev:v1:uu` server, then use the authorized completed test order to verify 0/1/6-photo submission, History `View Review`, Shop/Market/Product projection, and seller reply.
- Browser card acceptance remains blocked by the existing missing local Playwright harness dependency; no dependency upgrade was made.
