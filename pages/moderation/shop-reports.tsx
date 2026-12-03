import { useCallback, useEffect, useRef, useState } from 'react'
import { Skeleton } from '@/components/ui/skeleton'
import ShiningButton from '@/components/animata/button/shining-button'
import { useMarketplaceSession } from '@/components/listings/marketplace-session'
import { marketplaceRequest } from '@/lib/listings-api'
import { reportTextLimit, reportReasons, validReportText } from '@/lib/shop-report'
import type { ReportRow, ReportStatus } from '@/lib/shop-report'
import styles from '@/components/shops/shop-report.module.css'

// No public navigation entry. The database, not this page, authorizes moderators.
export default function ShopReportModeration() {
  const session = useMarketplaceSession()
  const [status, setStatus] = useState<ReportStatus>('pending')
  const [rows, setRows] = useState<ReportRow[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const serial = useRef(0)
  const saving = useRef(false)
  const actor = session.seller?.id
  const [loadedFor, setLoadedFor] = useState('')
  const [loadedStatus, setLoadedStatus] = useState<ReportStatus | null>(null)
  const load = useCallback(async () => {
    const version = ++serial.current
    setRows([]); setLoadedFor(''); setSelected(''); setNote(''); setError(''); setLoading(true)
    try {
      const data = await marketplaceRequest<ReportRow[]>(`/api/shop/report-moderation?status=${status}`, 'GET')
      if (version === serial.current) { setRows(data); setLoadedFor(actor || ''); setLoadedStatus(status) }
    } catch (failure) {
      if (version === serial.current) setError(failure instanceof Error ? failure.message : 'Unable to load reports.')
    } finally { if (version === serial.current) setLoading(false) }
  }, [status, actor])
  useEffect(() => {
    if (actor && !session.loading) void load()
    else { ++serial.current; setRows([]); setLoadedFor(''); setError('') }
    return () => { ++serial.current }
  }, [actor, session.loading, load])
  const decide = async (decision: 'dismissed' | 'upheld') => {
    if (!selected || loadedFor !== actor || loadedStatus !== status || status !== 'pending' || !validReportText(note) || !note.trim() || saving.current) return
    saving.current = true; setBusy(true); setError('')
    const version = serial.current
    try {
      await marketplaceRequest('/api/shop/report-moderation', 'POST', { reportId: selected, decision, note: note.trim() })
      if (version === serial.current) await load()
    } catch (failure) {
      if (version === serial.current) setError(failure instanceof Error ? failure.message : 'Unable to record decision.')
    } finally { saving.current = false; setBusy(false) }
  }
  const visible = Boolean(actor && loadedFor === actor && loadedStatus === status && !session.loading)
  return <main className={styles.moderation}>
    <h1>Content report moderation</h1>
    <p>Restricted review queue. Decisions are recorded; they do not automatically remove content or change any order.</p>
    {session.loading ? <Skeleton className={styles.queueSkeleton} /> : !actor ? <p role="alert">{session.error || 'Sign in with an authorized moderator account.'}</p> : <>
      <div className={styles.actions}>
        {(['pending', 'upheld', 'dismissed'] as const).map(value => <ShiningButton key={value} variant={status === value ? 'purple' : 'outline'} showArrow={false} disabled={busy} onClick={() => setStatus(value)}>{value === 'pending' ? 'Pending' : value === 'upheld' ? 'Upheld' : 'Dismissed'}</ShiningButton>)}
        <ShiningButton variant="outline" showArrow={false} disabled={busy || loading} onClick={() => void load()}>Refresh</ShiningButton>
      </div>
      {loading && <div aria-busy="true" aria-label="Loading reports"><Skeleton className={styles.queueSkeleton} /><Skeleton className={styles.queueSkeleton} /></div>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {visible && <>
        <p className={styles.muted}>Up to 50 reports per view. Pending reports are processed oldest first.</p>
        {rows.length === 0 && <p>No reports in this view.</p>}
        {rows.map(row => <article key={row.id} className={styles.reportCard}>
          <h2>{row.targetName}</h2>
          <p>{reportReasons[row.targetKind].find(([value]) => value === row.reason)?.[1] || row.reason} · {new Date(row.createdAt).toLocaleString()}</p>
          <p className={styles.muted}>{row.targetKind} ID: {row.targetId} · Report ID: {row.id}</p>
          {row.photoId && <div><p>Reported photo ID: {row.photoId}</p><img className={styles.evidencePhoto} src={row.targetKind === 'review' ? `/api/reviews/photos/${row.photoId}?reviewId=${row.targetId}` : `/api/listing-media/${row.photoId}`} alt="Reported photo (may be unavailable if removed)"/></div>}
          {typeof row.evidence.imageUrl === 'string' && (row.evidence.imageUrl.startsWith('/api/shop/logo-image/') || row.evidence.imageUrl.startsWith('/api/profile/avatar/')) && <img className={styles.evidencePhoto} src={row.evidence.imageUrl} alt="Reported identity image (current public route)"/>}
          <details><summary>Content snapshot at submission</summary><pre className={styles.details}>{JSON.stringify(row.evidence, null, 2)}</pre></details>
          <p className={styles.details}>{row.details || 'No additional details.'}</p>
          {row.status === 'pending' ? <>
            {selected === row.id ? <>
              <label className={styles.field}>Decision note (required)<textarea maxLength={reportTextLimit} value={note} disabled={busy} onChange={event => setNote(event.target.value)} /></label>
              <div className={styles.actions}>
                <ShiningButton variant="outline" disabled={busy} showArrow={false} onClick={() => { setSelected(''); setNote('') }}>Cancel</ShiningButton>
                <ShiningButton variant="purple" disabled={busy || !note.trim()} loading={busy} showArrow={false} onClick={() => void decide('dismissed')}>Dismiss report</ShiningButton>
                <ShiningButton variant="red" disabled={busy || !note.trim()} loading={busy} showArrow={false} onClick={() => void decide('upheld')}>Uphold report</ShiningButton>
              </div>
            </> : <ShiningButton variant="purple" disabled={busy} showArrow={false} onClick={() => { setSelected(row.id); setNote('') }}>Review report</ShiningButton>}
          </> : <p className={styles.details}>Decision: {row.status} · {row.note} {row.decidedAt && `· ${new Date(row.decidedAt).toLocaleString()}`}</p>}
        </article>)}
      </>}
    </>}
  </main>
}
