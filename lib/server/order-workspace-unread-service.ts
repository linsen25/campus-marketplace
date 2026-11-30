import { ListingApiError } from '@/lib/listing-validation'
import { requireFinancialEnvironment } from '@/lib/server/financial-capabilities-service'
import { requireMarketplaceUser } from '@/lib/server/marketplace-auth'
import { createMarketplaceClient } from '@/lib/supabase/server'
import type { MarketplaceContext } from '@/lib/supabase/server'

export type OrderWorkspaceUnreadCounts = {
  purchases: number
  sales: number
}

const emptyCounts: OrderWorkspaceUnreadCounts = { purchases: 0, sales: 0 }

function counts(value: unknown): OrderWorkspaceUnreadCounts {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new ListingApiError('Unable to load Order updates.', 503)
  const data = value as Record<string, unknown>
  const read = (key: keyof OrderWorkspaceUnreadCounts) => {
    const count = data[key]
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0)
      throw new ListingApiError('Unable to load Order updates.', 503)
    return count
  }
  return { purchases: read('purchases'), sales: read('sales') }
}

function workspace(value: unknown): 'purchases' | 'sales' {
  if (value !== 'purchases' && value !== 'sales')
    throw new ListingApiError('Invalid Orders workspace.')
  return value
}

export function createOrderWorkspaceUnreadService(context: MarketplaceContext) {
  requireFinancialEnvironment()
  const client = createMarketplaceClient(context)
  async function call(name: string, params: Record<string, unknown>) {
    await requireMarketplaceUser(client)
    const { data, error } = await client.rpc(name, params)
    // The endpoint ships alongside a forward-only migration. Until that
    // migration is present, hide badges rather than inventing client counts.
    if (error?.code === 'PGRST202') return null
    if (error) {
      const status =
        error.code === '42501' ? 403 : error.code === '23514' ? 400 : 503
      throw new ListingApiError('Unable to update Order notifications.', status)
    }
    return counts(data)
  }
  return {
    async unread() {
      return (
        (await call('marketplace_order_workspace_unread', {})) || emptyCounts
      )
    },
    async markRead(value: unknown) {
      return (
        (await call('marketplace_mark_order_workspace_read', {
          p_workspace: workspace(value),
        })) || emptyCounts
      )
    },
  }
}
