import { ListingApiError } from '@/lib/listing-validation'
import { requireMarketplaceUser } from '@/lib/server/marketplace-auth'
import { createTrustedFinancialClient } from '@/lib/server/financial-capabilities-service'
import {
  shopBillingCancellationEnabled,
  shopBillingCheckoutConfiguration,
} from '@/lib/server/shop-billing-environment'
import { stripeRuntime } from '@/lib/server/stripe-runtime'
import { createMarketplaceClient } from '@/lib/supabase/server'
import type { MarketplaceContext } from '@/lib/supabase/server'

const unavailable = () =>
  new ListingApiError('Shop Billing cancellation is unavailable.', 503)

function stripeTime(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? new Date(value * 1000).toISOString()
    : null
}

function currentPeriodEnd(subscription: unknown) {
  if (!subscription || typeof subscription !== 'object') return null
  const items = (subscription as { items?: { data?: unknown[] } }).items?.data
  const item = Array.isArray(items) && items.length === 1 ? items[0] : null
  return stripeTime(
    item && typeof item === 'object'
      ? (item as { current_period_end?: unknown }).current_period_end
      : null
  )
}

/** Owner-scoped cancellation: the browser never supplies a Stripe identifier. */
export async function cancelShopBillingAutoRenew(context: MarketplaceContext) {
  if (!shopBillingCancellationEnabled()) throw unavailable()
  const user = await requireMarketplaceUser(createMarketplaceClient(context))
  const config = shopBillingCheckoutConfiguration()
  const trusted = createTrustedFinancialClient()
  const { data, error } = await trusted.rpc(
    'marketplace_shop_billing_prepare_cancel',
    { p_owner: user.id, p_platform: config.platform }
  )
  if (error || !data || typeof data !== 'object') throw unavailable()
  const state = data as Record<string, unknown>
  if (state.state === 'none')
    throw new ListingApiError(
      'No active auto-renewing Shop plan was found.',
      409
    )
  if (state.state === 'already_requested')
    return { status: 'already_requested' as const, periodEnd: null }
  const subscriptionId =
    typeof state.subscriptionId === 'string' ? state.subscriptionId : ''
  const customerId =
    typeof state.customerId === 'string' ? state.customerId : ''
  if (
    !/^sub_[A-Za-z0-9]+$/.test(subscriptionId) ||
    !/^cus_[A-Za-z0-9]+$/.test(customerId)
  )
    throw unavailable()
  const runtime = await stripeRuntime()
  const subscription = await runtime.stripe.subscriptions.update(
    subscriptionId,
    {
      cancel_at_period_end: true,
    }
  )
  if (
    subscription.livemode ||
    subscription.id !== subscriptionId ||
    subscription.customer !== customerId ||
    !subscription.cancel_at_period_end
  )
    throw unavailable()
  // Stripe's Subscription object has no mutable `updated` timestamp. This
  // is the controlled server reconciliation time, not the subscription's
  // creation time, so a valid cancellation cannot be discarded as stale.
  const providerUpdatedAt = new Date().toISOString()
  const recorded = await trusted.rpc(
    'marketplace_shop_billing_record_cancel_request',
    {
      p_owner: user.id,
      p_platform: config.platform,
      p_value: {
        subscriptionId,
        customerId,
        cancelAtPeriodEnd: true,
        providerUpdatedAt,
      },
    }
  )
  if (recorded.error) throw unavailable()
  // cancel_at is a provider scheduling field. The paid coverage boundary is
  // the Subscription Item's current period end, which is what the membership
  // projection continues to honor after cancellation.
  return {
    status: 'scheduled' as const,
    periodEnd: currentPeriodEnd(subscription),
  }
}
