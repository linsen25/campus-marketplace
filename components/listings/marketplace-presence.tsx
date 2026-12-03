import { useEffect, useRef } from 'react'
import { useMarketplaceSession } from '@/components/listings/marketplace-session'
import { presenceHeartbeatMs } from '@/lib/marketplace-presence'

// Mounted once inside the Marketplace provider; never mounted on the Admin route.
export function MarketplacePresence() {
  const { seller, loading } = useMarketplaceSession()
  const actor = loading ? null : seller?.id ?? null
  const last = useRef<{ actor: string; at: number } | null>(null)
  useEffect(() => {
    if (!actor) return
    let stopped = false
    let pending: AbortController | null = null
    const tick = () => {
      if (stopped || pending || document.visibilityState !== 'visible' || !navigator.onLine) return
      const now = Date.now()
      if (last.current?.actor === actor && now - last.current.at >= 0 && now - last.current.at < presenceHeartbeatMs) return
      last.current = { actor, at: now }
      const controller = new AbortController()
      pending = controller
      const timeout = window.setTimeout(() => controller.abort(), 12_000)
      void fetch('/api/presence', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
        headers: { 'Content-Type': 'application/json', 'X-Marketplace-Request': '1' },
        body: '{}',
      }).then(response => {
        if (response.status === 401 || response.status === 403) stop()
        // Presence is best-effort. It must never interfere with orders or browsing.
      }).catch(() => { /* Retry at the next eligible heartbeat. */ }).finally(() => {
        window.clearTimeout(timeout)
        if (pending === controller) pending = null
      })
    }
    const timer = window.setInterval(tick, presenceHeartbeatMs)
    const stop = () => {
      stopped = true
      pending?.abort()
      window.clearInterval(timer)
    }
    const storage = (event: StorageEvent) => { if (event.key === 'marketplace-session-ended') stop() }
    document.addEventListener('visibilitychange', tick)
    window.addEventListener('online', tick)
    window.addEventListener('marketplace-session-ended', stop)
    window.addEventListener('storage', storage)
    tick()
    return () => {
      stop()
      document.removeEventListener('visibilitychange', tick)
      window.removeEventListener('online', tick)
      window.removeEventListener('marketplace-session-ended', stop)
      window.removeEventListener('storage', storage)
    }
  }, [actor])
  return null
}
