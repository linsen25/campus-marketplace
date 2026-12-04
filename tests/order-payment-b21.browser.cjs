/* global window */
// Real B21 Buyer component with local API/Stripe mocks; no network or provider call.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { root, build } = require('./message-payload.browser.cjs')
const aliases = require('./browser-fixture-mocks.cjs')(root)

fs.writeFileSync(
  path.join(root, 'b21-mocks.jsx'),
  `
export const useRouter=()=>({push:async()=>{}});
const refreshCapabilities=async()=>{window.capabilityRefreshes++};
export const useFinancialCapabilities=()=>({data:{paymentMethod:{status:'set'}},error:null,refresh:refreshCapabilities});
export const mutateCampusOrder=async()=>{window.starts++;if(window.holdStart)await new Promise(r=>window.releaseStart=r);return window.startResult};
import React from 'react';
const stripe={confirmCardPayment:async(clientSecret)=>{window.confirms++;window.confirmContract=clientSecret===window.startResult.paymentConfirmation.clientSecret;if(window.holdConfirm)await new Promise(r=>window.releaseConfirm=r);if(window.confirmError)return {error:{type:window.confirmError}};return {paymentIntent:{id:'pi_Order',status:window.confirmStatus}}}};
const stripePromise=Promise.resolve(stripe);
export const getStripeClient=()=>stripePromise;
export const Elements=({children,stripe:client,options})=>{React.useEffect(()=>{window.elementsContract=client===stripePromise&&options.clientSecret===window.startResult.paymentConfirmation.clientSecret},[client,options.clientSecret]);return <>{children}</>};
export const useStripe=()=>stripe;
`
)
aliases['next/router'] = path.join(root, 'b21-mocks.jsx')
aliases['@/hooks/use-financial-capabilities'] = path.join(root, 'b21-mocks.jsx')
aliases['@/lib/orders-api'] = path.join(root, 'b21-mocks.jsx')
aliases['@/lib/stripe-client'] = path.join(root, 'b21-mocks.jsx')
aliases['@stripe/react-stripe-js'] = path.join(root, 'b21-mocks.jsx')

fs.writeFileSync(
  path.join(root, 'entry.tsx'),
  `
import React from 'react';import {createRoot} from 'react-dom/client';import {OrderCampusPayment} from '@/components/home/order-campus-payment';
const order={id:'21222222-2222-4222-8222-222222222222',requestId:'r',conversationId:'c',listingId:'l',buyerId:'b',sellerId:'s',snapshot:{listing:{id:'l',liveId:'l',title:'Item',price:10000,currency:'CAD',category:'Other',availability:'unavailable',photoUrls:[]},draft:{price:10000,fulfillment:'shipping',location:'',scheduleMode:'tbd',shippingCost:'included',shippingFee:null,shippingMethod:'',note:''},buyer:'Buyer',seller:'Seller'},lifecycle:'open',holdsListing:true,moneyStatus:'finalized',paymentStatus:'pending',paymentPaidAt:null,payoutStatus:'not_eligible',fulfillmentStatus:'awaiting_payment',itemAmount:10000,shippingAmount:0,serviceFee:825,totalAmount:10825,createdAt:new Date().toISOString(),reservationStartedAt:null,reservationExpiresAt:null,campusPayment:{inspectionConfirmedAt:new Date().toISOString(),itemCents:10000,feeCents:825,totalCents:10825,feeRule:'test'}};
window.starts=0;window.confirms=0;window.refreshes=0;window.capabilityRefreshes=0;window.confirmStatus='succeeded';window.startResult={order:{...order,paymentStatus:'processing'},serverTime:new Date().toISOString(),paymentConfirmation:{orderId:order.id,attemptId:'a',paymentIntentId:'pi_Order',clientSecret:'pi_Order_secret_Synthetic',nextAction:'confirm'}};
function Harness(){const [current,setCurrent]=React.useState(order);return <OrderCampusPayment order={current} role="buyer" onRefresh={async()=>{window.refreshes++}} onUpdated={(value)=>{window.updated=value.paymentStatus;setCurrent(value)}}/>}
createRoot(document.getElementById('root')).render(<Harness/>);
`
)

async function main() {
  await build(aliases)
  for (const file of ['entry.tsx', 'api.ts'])
    if (fs.existsSync(path.join(root, file)))
      fs.unlinkSync(path.join(root, file))
  const {
    chromium,
  } = require('./artifacts/browser-tools/node_modules/playwright-core')
  const browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
  })
  try {
    const page = await browser.newPage({
      viewport: { width: 430, height: 800 },
    })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route(/^https?:/, (route) => route.abort())
    await page.goto(
      'file:///' + path.join(root, 'index.html').replaceAll('\\', '/')
    )
    const pay = page.getByRole('button', { name: 'Pay by UU', exact: true })
    try {
      await pay.waitFor({ timeout: 10000 })
    } catch (error) {
      const entryStarted = await page.evaluate(
        () => typeof window.starts === 'number'
      )
      throw Error(
        `B21 Pay control did not render; entryStarted=${entryStarted}; pageErrors=${errors.length}`,
        { cause: error }
      )
    }
    await page.evaluate(() => {
      window.holdStart = true
    })
    await pay.click({ noWaitAfter: true })
    await page.waitForFunction(() => window.starts === 1)
    assert.equal(await page.evaluate(() => window.starts), 1)
    const pendingPay = page
      .locator('[data-campus-payment] button')
      .filter({ hasText: 'Pay by UU' })
    assert.equal(
      await pendingPay.isDisabled(),
      true,
      'initial payment action is disabled during preparation'
    )
    await pendingPay.evaluate((button) => button.click())
    assert.equal(await page.evaluate(() => window.starts), 1)
    assert.equal(await page.evaluate(() => window.confirms), 0)
    await page.evaluate(() => window.releaseStart())
    const securePay = page.getByRole('button', {
      name: 'Pay securely',
      exact: true,
    })
    try {
      await securePay.waitFor({ timeout: 10000 })
      await page.waitForFunction(() => window.elementsContract === true)
    } catch (error) {
      const diagnostics = await page.evaluate(() => ({
        starts: window.starts,
        confirms: window.confirms,
        refreshes: window.refreshes,
        capabilityRefreshes: window.capabilityRefreshes,
        dialogOpen: Boolean(document.querySelector('dialog[open]')),
        unavailable: Array.from(document.querySelectorAll('[role=alert]')).some(
          (el) =>
            el.textContent.includes('Payment is not available for this Order.')
        ),
        alertCount: document.querySelectorAll('[role=alert]').length,
        elementsContract: window.elementsContract === true,
      }))
      throw Error(
        'B21 payment form failed: ' +
          JSON.stringify(diagnostics) +
          '; pageErrors=' +
          errors.length,
        { cause: error }
      )
    }
    assert.equal(await page.evaluate(() => window.starts), 1)
    await page.evaluate(() => {
      window.holdConfirm = true
    })
    await securePay.click()
    await page.waitForFunction(
      () => window.confirms === 1 && typeof window.releaseConfirm === 'function'
    )
    const confirming = page.getByRole('button', {
      name: 'Confirming...',
      exact: true,
    })
    assert.equal(await confirming.isDisabled(), true)
    await confirming.evaluate((button) => button.click())
    assert.equal(await page.evaluate(() => window.confirms), 1)
    await page.evaluate(() => window.releaseConfirm())
    await page.waitForFunction(() => window.refreshes === 1)
    await page.locator('dialog[open]').waitFor({ state: 'hidden' })
    assert.equal(await page.evaluate(() => window.elementsContract), true)
    assert.equal(await page.evaluate(() => window.updated), 'processing')
    assert.equal(await page.evaluate(() => window.starts), 1)
    assert.equal(await page.evaluate(() => window.confirms), 1)
    assert.equal(await page.evaluate(() => window.confirmContract), true)
    assert.equal(
      await page.getByRole('heading', { name: 'Payment confirmed' }).count(),
      0
    )
    assert.equal(await page.evaluate(() => window.refreshes), 1)
    assert.equal(await page.locator('[data-campus-payment="paid"]').count(), 0)
    assert.deepEqual(errors, [])
    console.log(
      'PASS B21 Buyer Pay normal click, duplicate-submit guard, Stripe.js confirmation, authoritative refresh, and no client-side Paid projection'
    )
  } finally {
    await browser.close()
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
