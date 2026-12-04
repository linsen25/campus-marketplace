/*
 * Run-ID scoped browser hand-off for the real Stripe TEST flow.
 *
 * This script owns only fresh, local persistent Chrome profiles.  It does not
 * inspect existing Chrome profiles, cookies, or saved credentials.  A user can
 * log into the two visible contexts normally; after both reach /home the
 * script records a non-sensitive readiness checkpoint for the next workflow
 * phase.  Business actions remain UI-driven and are intentionally not
 * substituted with direct database writes.
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const EXPECTED_RUN_ID = 'UU-STRIPE-E2E-20261203-01'
const args = Object.fromEntries(
  process.argv
    .slice(2)
    .map((value, index, all) =>
      value.startsWith('--') ? [value.slice(2), all[index + 1]] : []
    )
    .filter(([key]) => key)
)
const runId = args['run-id']
const origin = args.origin || 'http://127.0.0.1:3000'
const sellerCdp = args['seller-cdp'] || process.env.UU_STRIPE_SELLER_CDP || ''
const buyerCdp = args['buyer-cdp'] || process.env.UU_STRIPE_BUYER_CDP || ''

if (runId !== EXPECTED_RUN_ID) {
  console.error('BLOCKED: unexpected or missing Run ID')
  process.exitCode = 2
  return
}
if (!/^http:\/\/127\.0\.0\.1:3000$/.test(origin)) {
  console.error('BLOCKED: E2E runner accepts only the loopback TEST origin')
  process.exitCode = 2
  return
}

const artifacts = path.join(os.tmpdir(), 'uu-stripe-e2e', runId)
const statePath = path.join(artifacts, 'browser-readiness.json')
const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const playwright = require('./artifacts/browser-tools/node_modules/playwright-core')

function sessionSummary(page, role) {
  return page.evaluate(async (expectedRole) => {
    // Listings are publicly readable, so their status says nothing about
    // authentication.  Account is an authenticated, non-mutating endpoint.
    const protectedProbe = await fetch('/api/profile/account', {
      credentials: 'same-origin',
    })
    return {
      url: location.href,
      title: document.title,
      hasRoot: Boolean(document.querySelector('#__next')),
      protectedStatus: protectedProbe.status,
      expectedRole,
    }
  }, role)
}

function isAuthenticatedWorkspace(summary) {
  // /home renders a shell for anonymous visitors too.  The protected route
  // is the only session evidence retained by the checkpoint; page copy may
  // contain an unrelated anonymous-region prompt during hydration.
  return summary.hasRoot && summary.protectedStatus === 200
}

async function waitForHome(page, role) {
  // A cold Next dev compilation may keep DOMContentLoaded pending even after
  // the navigation is committed.  Authentication readiness is established by
  // the rendered workspace below, not by that transport event.
  await page.goto(`${origin}/home`, { waitUntil: 'commit', timeout: 60_000 })
  const deadline = Date.now() + 20 * 60 * 1000
  let stableAuthenticatedObservations = 0
  while (Date.now() < deadline) {
    const summary = await sessionSummary(page, role)
    if (
      new URL(summary.url).pathname === '/home' &&
      isAuthenticatedWorkspace(summary)
    ) {
      stableAuthenticatedObservations += 1
      if (stableAuthenticatedObservations >= 3) return summary
    } else {
      stableAuthenticatedObservations = 0
    }
    await page.waitForTimeout(1000)
  }
  throw new Error(
    `${role} did not reach the authenticated /home workspace within 20 minutes`
  )
}

async function main() {
  assert(fs.existsSync(chrome), 'Google Chrome executable is required')
  fs.mkdirSync(artifacts, { recursive: true })
  const sellerBrowser = sellerCdp
    ? await playwright.chromium.connectOverCDP(sellerCdp)
    : null
  const buyerBrowser = buyerCdp
    ? await playwright.chromium.connectOverCDP(buyerCdp)
    : null
  const sellerContext = sellerBrowser
    ? sellerBrowser.contexts()[0]
    : await playwright.chromium.launchPersistentContext(
        path.join(artifacts, 'seller-profile'),
        {
          executablePath: chrome,
          headless: false,
          viewport: { width: 1440, height: 900 },
        }
      )
  const buyerContext = buyerBrowser
    ? buyerBrowser.contexts()[0]
    : await playwright.chromium.launchPersistentContext(
        path.join(artifacts, 'buyer-profile'),
        {
          executablePath: chrome,
          headless: false,
          viewport: { width: 1440, height: 900 },
        }
      )
  try {
    const seller = sellerContext.pages()[0] || (await sellerContext.newPage())
    const buyer = buyerContext.pages()[0] || (await buyerContext.newPage())
    console.log(
      'READY: waiting for ordinary seller and buyer sessions in isolated TEST contexts.'
    )
    const [sellerState, buyerState] = await Promise.all([
      waitForHome(seller, 'seller'),
      waitForHome(buyer, 'buyer'),
    ])
    // No cookie, JWT, user id, or page body is persisted.
    fs.writeFileSync(
      statePath,
      JSON.stringify(
        {
          runId,
          origin,
          authenticatedAt: new Date().toISOString(),
          seller: {
            path: new URL(sellerState.url).pathname,
            protectedStatus: sellerState.protectedStatus,
          },
          buyer: {
            path: new URL(buyerState.url).pathname,
            protectedStatus: buyerState.protectedStatus,
          },
        },
        null,
        2
      )
    )
    console.log(
      `PASS: authenticated browser readiness checkpoint written to ${statePath}`
    )
  } finally {
    if (sellerBrowser) await sellerBrowser.close()
    else await sellerContext.close()
    if (buyerBrowser) await buyerBrowser.close()
    else await buyerContext.close()
  }
}

main().catch((error) => {
  console.error(
    `FAIL: ${error instanceof Error ? error.message : String(error)}`
  )
  process.exitCode = 1
})
