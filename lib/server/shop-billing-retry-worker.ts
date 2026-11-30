import { ListingApiError } from '@/lib/listing-validation'
import { createTrustedFinancialClient } from '@/lib/server/financial-capabilities-service'
import {
  shopBillingRetryWorkerEnabled,
  shopBillingWebhookConfiguration,
} from '@/lib/server/shop-billing-environment'
import { processShopBillingWebhookEvent } from '@/lib/server/shop-billing-webhook'

/** Worker-only retry selector. Event claiming remains in the existing leased RPC. */
export async function drainShopBillingWebhookRetries(limit = 10) {
  if (!shopBillingRetryWorkerEnabled())
    throw new ListingApiError('Shop Billing retry worker is unavailable.', 503)
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 25)
    throw new ListingApiError('Invalid Shop Billing retry request.')
  const config = shopBillingWebhookConfiguration()
  const { data, error } = await createTrustedFinancialClient().rpc(
    'marketplace_shop_billing_claim_due_events',
    { p_platform: config.platform, p_limit: limit }
  )
  if (error || !Array.isArray(data))
    throw new ListingApiError('Shop Billing retry worker is unavailable.', 503)
  let processed = 0
  for (const row of data) {
    const eventId =
      row &&
      typeof row === 'object' &&
      typeof row.provider_event_id === 'string'
        ? row.provider_event_id
        : null
    if (!eventId) continue
    await processShopBillingWebhookEvent(eventId)
    processed++
  }
  return { processed }
}
