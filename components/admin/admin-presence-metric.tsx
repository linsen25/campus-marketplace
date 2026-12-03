import { useEffect, useState } from 'react'
import { marketplaceRequest } from '@/lib/listings-api'
import { presenceRefreshMs, validPresenceSummary } from '@/lib/marketplace-presence'
import type { PresenceSummary } from '@/lib/marketplace-presence'
import styles from './admin-console.module.css'

export function AdminPresenceMetric({ actor }: { actor: string }) {
  const [summary, setSummary] = useState<PresenceSummary | null>(null)
  const [error, setError] = useState(false)
  useEffect(() => {
    let active = true, pending = false
    const tick = async () => {
      if (!active || pending || document.visibilityState !== 'visible') return
      pending = true
      try {
        const result = await marketplaceRequest<unknown>('/api/admin/presence', 'GET')
        if (!validPresenceSummary(result, actor)) throw new Error('Invalid presence response')
        if (active) { setSummary(result); setError(false) }
      } catch { if (active) { setSummary(null); setError(true) } }
      finally { pending = false }
    }
    setSummary(null); setError(false)
    const timer = window.setInterval(() => { void tick() }, presenceRefreshMs)
    const visible = () => {
      if (document.visibilityState === 'visible') { setSummary(null); void tick() }
    }
    document.addEventListener('visibilitychange', visible)
    void tick()
    return () => { active = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', visible) }
  }, [actor])
  const value = summary?.viewerId === actor ? summary : null
  return <article className={styles.stat}>
    <span>Online now (estimated)</span>
    <strong>{value ? value.activeUsers.toLocaleString('en-CA') : '—'}</strong>
    <small className={styles.metricNote}>{error ? 'Unavailable · automatic retry' : value ? `Active browser/PWA heartbeat within 150s · ${new Date(value.asOf).toLocaleTimeString('en-CA', { timeZone: 'America/Toronto' })}` : 'Checking recent activity…'}</small>
  </article>
}
