import type Stripe from 'stripe'

import { ListingApiError } from '@/lib/listing-validation'
import { createTrustedFinancialClient } from '@/lib/server/financial-capabilities-service'
import {
  shopBillingCheckoutConfiguration,
  shopBillingEntitlementSyncEnabled,
} from '@/lib/server/shop-billing-environment'
import { stripeRuntime } from '@/lib/server/stripe-runtime'

const unavailable = () =>
  new ListingApiError(
    'Shop Billing payment reconciliation is unavailable.',
    503
  )
const terminal = () => Object.assign(unavailable(), { billingTerminal: true })

function iso(seconds: unknown) {
  if (!Number.isSafeInteger(seconds) || (seconds as number) < 0)
    throw terminal()
  return new Date((seconds as number) * 1000).toISOString()
}

function monthEnd(start: string) {
  const date = new Date(start)
  const end = new Date(date)
  end.setUTCMonth(end.getUTCMonth() + 1)
  if (end <= date) throw terminal()
  return end.toISOString()
}

/** Re-fetches all payment facts. Webhook snapshots and browser metadata are never proof. */
export async function reconcileShopBillingOneMonthCheckout(sessionId: string) {
  const config = shopBillingCheckoutConfiguration()
  const runtime = await stripeRuntime()
  const bindingResult = await createTrustedFinancialClient().rpc(
    'marketplace_shop_billing_one_month_checkout_binding',
    { p_platform: config.platform, p_session_id: sessionId }
  )
  if (
    bindingResult.error ||
    !bindingResult.data ||
    typeof bindingResult.data !== 'object'
  )
    throw terminal()
  const binding = bindingResult.data as Record<string, unknown>
  if (
    typeof binding.ownerId !== 'string' ||
    typeof binding.actionId !== 'string' ||
    typeof binding.priceId !== 'string' ||
    !['plus', 'pro'].includes(binding.tier as string)
  )
    throw terminal()
  const session = await runtime.stripe.checkout.sessions.retrieve(sessionId)
  if (
    session.livemode ||
    session.mode !== 'payment' ||
    session.payment_status !== 'paid' ||
    typeof session.customer !== 'string' ||
    typeof session.payment_intent !== 'string' ||
    session.metadata?.uu_shop_billing_owner !== binding.ownerId ||
    session.metadata?.uu_shop_billing_scope !== 'membership'
  )
    throw terminal()
  const intent = await runtime.stripe.paymentIntents.retrieve(
    session.payment_intent
  )
  if (
    intent.livemode ||
    intent.status !== 'succeeded' ||
    intent.customer !== session.customer ||
    intent.currency.toUpperCase() !== 'CAD' ||
    intent.metadata?.uu_shop_billing_owner !== binding.ownerId ||
    intent.metadata?.uu_shop_billing_scope !== 'membership'
  )
    throw terminal()
  const lines = await runtime.stripe.checkout.sessions.listLineItems(
    session.id,
    { limit: 2, expand: ['data.price'] }
  )
  if (lines.has_more || lines.data.length !== 1) throw terminal()
  const line = lines.data[0]
  const price = line.price as Stripe.Price | null
  if (
    !price ||
    price.id !== binding.priceId ||
    price.livemode ||
    !price.active ||
    price.type !== 'one_time' ||
    price.currency.toUpperCase() !== 'CAD' ||
    line.quantity !== 1 ||
    price.unit_amount === null ||
    intent.amount_received !== price.unit_amount ||
    session.amount_total !== price.unit_amount
  )
    throw terminal()
  const paidAt = iso(intent.created)
  const value = {
    customerId: session.customer,
    sessionId: session.id,
    paymentIntentId: intent.id,
    priceId: price.id,
    tier: binding.tier,
    currency: 'CAD',
    amountPaidCents: String(intent.amount_received),
    paidAt,
    servicePeriodStart: paidAt,
    servicePeriodEnd: monthEnd(paidAt),
    providerVersion: iso(session.created),
  }
  const reconciled = await createTrustedFinancialClient().rpc(
    'marketplace_shop_billing_reconcile_one_month_payment',
    {
      p_owner: binding.ownerId,
      p_action_id: binding.actionId,
      p_platform: config.platform,
      p_value: value,
    }
  )
  if (
    reconciled.error ||
    !reconciled.data ||
    typeof reconciled.data !== 'object'
  )
    throw terminal()
  const proofId = (reconciled.data as Record<string, unknown>).paymentProofId
  if (typeof proofId !== 'string') throw terminal()
  if (shopBillingEntitlementSyncEnabled()) {
    const applied = await createTrustedFinancialClient().rpc(
      'marketplace_shop_billing_apply_one_month_payment_proof',
      { p_payment_proof_id: proofId }
    )
    if (applied.error) throw terminal()
  }
  return { paymentProofId: proofId }
}
