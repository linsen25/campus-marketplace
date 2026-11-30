import { useCallback, useEffect, useRef, useState } from 'react'

import { marketplaceRequest } from '@/lib/listings-api'
import type { OrderWorkspace } from '@/lib/order-workspaces'
import type { OrderWorkspaceUnreadCounts } from '@/lib/server/order-workspace-unread-service'

const emptyCounts: OrderWorkspaceUnreadCounts = { purchases: 0, sales: 0 }

type Response = { counts: OrderWorkspaceUnreadCounts }

export function useOrderWorkspaceUnread(
  userId: string | undefined,
  refreshToken: number,
  enabled: boolean
) {
  const [counts, setCounts] = useState<OrderWorkspaceUnreadCounts>(emptyCounts)
  const countsRef = useRef(counts)
  const initialized = useRef(new Set<OrderWorkspace>())
  const pending = useRef(new Set<OrderWorkspace>())
  const generation = useRef(0)
  countsRef.current = counts

  const refresh = useCallback(async () => {
    if (!userId || !enabled) return
    const request = ++generation.current
    try {
      const result = await marketplaceRequest<Response>(
        '/api/orders/unread',
        'GET'
      )
      if (request === generation.current) setCounts(result.counts)
    } catch {
      // Badges are optional presentation. Never replace server authority with
      // a browser-derived count when their dedicated capability is unavailable.
      if (request === generation.current) setCounts(emptyCounts)
    }
  }, [enabled, userId])

  useEffect(() => {
    generation.current++
    initialized.current.clear()
    pending.current.clear()
    setCounts(emptyCounts)
  }, [userId, enabled])

  useEffect(() => {
    void refresh()
  }, [refresh, refreshToken])

  const markRead = useCallback(
    async (workspace: OrderWorkspace) => {
      if (!userId || !enabled || pending.current.has(workspace)) return
      if (
        initialized.current.has(workspace) &&
        countsRef.current[workspace] === 0
      )
        return
      pending.current.add(workspace)
      try {
        const result = await marketplaceRequest<Response>(
          '/api/orders/unread',
          'POST',
          { workspace }
        )
        initialized.current.add(workspace)
        setCounts(result.counts)
      } catch {
        // Keep the badge visible if the acknowledged server write did not
        // complete; a later successful workspace load can retry safely.
      } finally {
        pending.current.delete(workspace)
      }
    },
    [enabled, userId]
  )

  return { counts, refresh, markRead }
}
