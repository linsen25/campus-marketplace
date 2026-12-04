import { useEffect, useRef, useState } from 'react'

import ShiningButton from '@/components/animata/button/shining-button'
import type { AdminAccess } from '@/lib/admin-console'
import { marketplaceRequest } from '@/lib/listings-api'
import styles from './admin-console.module.css'

type Row = { id: string; ownerId: string | null; surface: string; subjectKey: string; content: string; reason: string; state: 'pending' | 'approved' | 'rejected' | 'consumed'; submittedAt: string; expiresAt: string; decidedAt: string | null; decisionReason: string | null }
type Page = { access: AdminAccess; rows: Row[]; next: { at: string; id: string } | null }
const valid = (value: unknown, actor: string): value is Page => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const v = value as Partial<Page>
  return v.access?.viewerId === actor && v.access.reports === true && Array.isArray(v.rows) && v.rows.every(row => row && typeof row.id === 'string' && typeof row.surface === 'string' && typeof row.subjectKey === 'string' && typeof row.content === 'string' && typeof row.reason === 'string' && ['pending','approved','rejected','consumed'].includes(row.state))
}
export default function AdminContentSafetyReviews({ access }: { access: AdminAccess }) {
  const [data, setData] = useState<Page | null>(null)
  const [selected, setSelected] = useState<Row | null>(null)
  const [reason, setReason] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [epoch, setEpoch] = useState(0)
  const command = useRef<string | null>(null)
  useEffect(() => {
    let active = true
    setLoading(true); setError(''); setSelected(null); setReason('')
    void marketplaceRequest<unknown>('/api/admin/content-safety-reviews?state=pending', 'GET').then(value => {
      if (!active) return
      if (!valid(value, access.viewerId)) throw new Error('Invalid content safety review response.')
      setData(value)
    }).catch(cause => { if (active) setError(cause instanceof Error ? cause.message : 'Unable to load content safety reviews.') }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [access.viewerId, epoch])
  const decide = async (decision: 'approve' | 'reject') => {
    if (!selected || busy || !reason.trim() || command.current) return
    const actionId = crypto.randomUUID()
    command.current = actionId; setBusy(true); setError('')
    try {
      const value = await marketplaceRequest<{ id: string; state: string; viewerId: string }>('/api/admin/content-safety-reviews', 'POST', { viewerId: access.viewerId, reviewId: selected.id, actionId, decision, reason: reason.trim() })
      if (value.id !== selected.id || value.viewerId !== access.viewerId || (value.state !== 'approved' && value.state !== 'rejected')) throw new Error('Invalid content safety decision response.')
      setEpoch(n => n + 1)
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to record content safety decision.') }
    finally { command.current = null; setBusy(false) }
  }
  return <section className={styles.panel} aria-label="Content safety review queue">
    <h2>Content safety queue</h2>
    <p className={styles.intro}>Only text held by trusted server moderation appears here. Approval authorizes one exact, version-bound retry; it does not publish a replacement.</p>
    {loading && <p aria-busy="true">Loading content safety reviews…</p>}
    {error && <><p className={styles.error} role="alert">{error}</p><ShiningButton variant="outline" showArrow={false} disabled={busy} onClick={() => setEpoch(n => n + 1)}>Retry</ShiningButton></>}
    {!loading && !error && data?.rows.length === 0 && <p>No pending content safety reviews.</p>}
    {data?.rows.map(row => <article className={styles.caseEvidence} key={row.id}>
      <p className={styles.metricNote}>{row.surface} · submitted {new Date(row.submittedAt).toLocaleString('en-CA', { timeZone: 'America/Toronto' })}</p>
      <p><strong>Reason:</strong> {row.reason}</p>
      <pre>{row.content}</pre>
      <ShiningButton variant="outline" size="compact" showArrow={false} disabled={busy} onClick={() => { setSelected(row); setReason('') }}>Review</ShiningButton>
    </article>)}
    {selected && <section className={styles.decision}><h3>Decide held content</h3><p className={styles.metricNote}>{selected.surface} · {selected.subjectKey}</p><label>Reason<textarea value={reason} maxLength={1000} disabled={busy} onChange={event => setReason(event.target.value)} /></label><div className={styles.reportDecisionActions}><ShiningButton variant="outline" showArrow={false} disabled={busy} onClick={() => { setSelected(null); setReason('') }}>Cancel</ShiningButton><ShiningButton variant="red" showArrow={false} loading={busy} disabled={busy || !reason.trim()} onClick={() => void decide('reject')}>Reject</ShiningButton><ShiningButton variant="purple" showArrow={false} loading={busy} disabled={busy || !reason.trim()} onClick={() => void decide('approve')}>Approve exact version</ShiningButton></div></section>}
  </section>
}
