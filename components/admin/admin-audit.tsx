import { useEffect, useRef, useState } from 'react'
import ShiningButton from '@/components/animata/button/shining-button'
import { useAdminReadCache } from '@/lib/admin-read-cache'
import { initialAuditCursor } from '@/lib/admin-audit'
import type { AuditCursor, AuditPage } from '@/lib/admin-audit'
import type { AdminAccess } from '@/lib/admin-console'
import styles from './admin-console.module.css'

function Header() { return <thead><tr><th>When (Toronto)</th><th>Target</th><th>Action</th><th>Operator ID</th><th>Note</th></tr></thead> }
export function AuditPreview() {
  return <section className={styles.panel}><h2>Audit Log</h2><p className={styles.intro}>Report decisions, moderation communications, review actions and correction emails share a single timeline.</p><div className={styles.tableWrap}><table><Header/><tbody><tr><td colSpan={5}>Live audit records are not loaded in this preview.</td></tr></tbody></table></div></section>
}
export default function AdminAudit({ access }: { access: AdminAccess }) {
  const cache=useAdminReadCache(),marketplaceRequest=cache.request
  const actor = access.viewerId
  const [stack, setStack] = useState<AuditCursor[]>([initialAuditCursor])
  const [epoch, setEpoch] = useState(0)
  const [data, setData] = useState<AuditPage | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const serial = useRef(0), cursor = stack[stack.length - 1]
  const reset = () => { ++serial.current; setData(null); setError(''); setLoading(true) }
  useEffect(() => {
    const request = ++serial.current
    const query = new URLSearchParams()
    if (cursor.report) { query.set('reportAt', cursor.report.at); query.set('reportId', cursor.report.id) }
    if (cursor.review) { query.set('reviewAt', cursor.review.at); query.set('reviewId', cursor.review.id) }
    if (cursor.mail) { query.set('mailAt', cursor.mail.at); query.set('mailId', cursor.mail.id) }
    if (cursor.contentSafety) { query.set('contentSafetyAt', cursor.contentSafety.at); query.set('contentSafetyId', cursor.contentSafety.id) }
    const path=`/api/admin/audit?${query}`,cached=cache.peek<AuditPage>(path)
    setData(cached??null);setError('');setLoading(!cached)
    void marketplaceRequest<AuditPage>(path, 'GET').then(result => {
      if (request !== serial.current) return
      if (result.access.viewerId !== actor || !result.access.audit || result.access.role !== access.role || !Array.isArray(result.rows)) throw new Error('Audit access changed.')
      setData(result)
    }).catch(e => { if (request === serial.current) setError(e instanceof Error ? e.message : 'Unable to load audit log.') }).finally(() => { if (request === serial.current) setLoading(false) })
    return () => { ++serial.current }
  }, [actor, access.role, cursor, epoch, cache, marketplaceRequest])
  if (!access.audit) return null
  return <section className={styles.panel}>
    <div className={styles.reportHeader}><div><h2>Audit Log</h2><p className={styles.intro}>Authoritative report decisions, moderation communications, review moderation and correction email attempts, newest first.</p></div><ShiningButton variant="outline" size="compact" showArrow={false} disabled={loading} onClick={() => { cache.clear();reset(); setStack([initialAuditCursor]); setEpoch(n => n + 1) }}>Refresh</ShiningButton></div>
    {loading && <p aria-busy="true">Loading audit records…</p>}
    {error && <><p className={styles.error} role="alert">{error}</p><ShiningButton variant="outline" showArrow={false} onClick={() => { cache.clear();reset(); setEpoch(n => n + 1) }}>Retry</ShiningButton></>}
    {data && data.access.viewerId === actor && <>
      {data.mailAvailable === false && <p className={styles.error} role="alert">Correction-email audit is not available in the database yet. Showing existing report and review records only.</p>}
      {data.contentSafetyAvailable === false && <p className={styles.error} role="alert">Content-safety audit is not available in the database yet. Showing other audit records only.</p>}
      <div className={styles.tableWrap}><table><Header/><tbody>{data.rows.length === 0 ? <tr><td colSpan={5}>No accessible audit records.</td></tr> : data.rows.map(row => <tr key={`${row.source}:${row.id}`}><td>{new Date(row.at).toLocaleString('en-CA', { timeZone: 'America/Toronto' })}</td><td>{row.targetKind} · {row.target}<details><summary>Record ID</summary><code>{row.id}</code></details></td><td>{row.action}</td><td>{row.actorId}</td><td>{row.note}</td></tr>)}</tbody></table></div>
      {(stack.length>1||data.next)&&<div className={styles.pagination}><ShiningButton variant="outline" showArrow={false} disabled={stack.length === 1} onClick={() => { reset(); setStack(s => s.slice(0, -1)) }}>Previous</ShiningButton><span>Page {stack.length}</span><ShiningButton variant="outline" showArrow={false} disabled={!data.next} onClick={() => { if (data.next) { const next = data.next; reset(); setStack(s => [...s, next]) } }}>Next</ShiningButton></div>}
    </>}
  </section>
}
