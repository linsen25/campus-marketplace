import type { GetServerSideProps } from 'next'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Flag, ShieldCheck, RefreshCw, ChevronRight, Package, Store, Users, LogOut, Mail } from 'lucide-react'
import ShiningButton from '@/components/animata/button/shining-button'
import AdminFilterSelect from '@/components/admin/admin-filter-select'
import { Skeleton } from '@/components/ui/skeleton'
import AdminSignIn from '@/components/admin/admin-sign-in'
import { reportUuid } from '@/lib/shop-report'
import { marketplaceRequest } from '@/lib/listings-api'
import { reportReasons, validReportText } from '@/lib/shop-report'
import type { ReportKind, ReportRow, ReportStatus } from '@/lib/shop-report'
import type { AdminAccess, AdminOverview, AdminPage, AdminCursor } from '@/lib/admin-console'
import styles from '@/components/admin/admin-console.module.css'
import AdminReviews, { ReviewPreview } from '@/components/admin/admin-reviews'
import AdminAudit, { AuditPreview } from '@/components/admin/admin-audit'
import AdminRemediationMail from '@/components/admin/admin-remediation-mail'
import AdminReportCommunication from '@/components/admin/admin-report-communication'
import AdminListingModeration from '@/components/admin/admin-listing-moderation'
import AdminSubjectModeration from '@/components/admin/admin-subject-moderation'
import AdminOverviewDashboard from '@/components/admin/admin-overview-dashboard'
import AdminFinancial from '@/components/admin/admin-financial'
import { canReadFinancial } from '@/lib/admin-financial'
import AdminCommunications from '@/components/admin/admin-communications'
import AdminContentSafetyReviews from '@/components/admin/admin-content-safety-reviews'
import { canReadCommunications, canWriteCommunications } from '@/lib/admin-customer-communications'
import { AdminReadCacheContext, adminAccessKey, createAdminReadCache } from '@/lib/admin-read-cache'

import AdminDirectory, { DirectoryPreview, ReportTarget, isDirectory } from '@/components/admin/admin-directory'
import type { DirectoryKind } from '@/components/admin/admin-directory'

type View = 'overview' | 'reports' | 'reviews' | 'content-safety' | 'audit' | 'financial' | 'communications' | 'permissions' | DirectoryKind
const viewNames: Record<View, string> = { overview: 'Overview', reports: 'Reports', reviews: 'Reviews', 'content-safety': 'Content safety', listings: 'Listings', shops: 'Shops', users: 'Users', audit: 'Audit Log', financial: 'Financial', communications: 'Communications', permissions: 'Permissions' }
function OverviewIcon({ width = 20, height = 20 }: { width?: number; height?: number }) { return <svg width={width} height={height} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg> }
function AuditIcon({ width = 20, height = 20 }: { width?: number; height?: number }) { return <svg width={width} height={height} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M3 12a9 9 0 1 1 3 6.7M3 5v7h7M12 7v5l3 2" strokeLinecap="round" strokeLinejoin="round"/></svg> }
function ReviewIcon({width=20,height=20}:{width?:number;height?:number}) { return <svg width={width} height={height} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-2.9-5.6 2.9 1.1-6.2L3 9.6l6.2-.9L12 3Z"/></svg> }
function FinancialIcon({width=20,height=20}:{width?:number;height?:number}) { return <svg width={width} height={height} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M7 15h4" strokeLinecap="round"/></svg> }
const icons = { overview: OverviewIcon, reports: Flag, reviews: ReviewIcon, 'content-safety': ShieldCheck, listings: Package, shops: Store, users: Users, audit: AuditIcon, financial: FinancialIcon, communications: Mail, permissions: ShieldCheck }
const date = (v: string) => new Date(v).toLocaleString('en-CA', { timeZone: 'America/Toronto' })
const count = (n: number | undefined) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n.toLocaleString('en-CA') : '—'
function allowed(view: View, access: AdminAccess) { return view === 'reports' || view === 'content-safety' ? access.reports : (view === 'reviews' || isDirectory(view)) ? access.platform : view === 'audit' ? access.audit : view === 'financial' ? canReadFinancial(access) : view === 'communications' ? canReadCommunications(access) : true }
const reportStatuses = [{value:'pending',label:'Pending'},{value:'upheld',label:'Upheld'},{value:'dismissed',label:'Dismissed'}] as const
const reportTargetIcons = {product:Package,shop:Store,seller:Users,review:ReviewIcon}
function ReportStatusCards({totals,status,onChange,disabled=false}:{totals:AdminOverview['reports'];status:ReportStatus;onChange:(value:ReportStatus)=>void;disabled?:boolean}) {
  return <div className={styles.reportStatusCards} aria-label="Report status totals across all targets">{reportStatuses.map(({value,label})=><button type="button" key={value} className={styles.reportStatusCard} aria-pressed={status===value} disabled={disabled} onClick={()=>onChange(value)}><span>{label}</span><strong>{count(totals?.[value])}</strong></button>)}</div>
}
function ReportReviewComparison({access,reportId}:{access:AdminAccess;reportId:string}) {
  const [expanded,setExpanded]=useState(false)
  return <section className={styles.caseEvidence}><button type="button" className={styles.caseToggle} aria-expanded={expanded} onClick={()=>setExpanded(v=>!v)}>{expanded?'Close current content':'Compare current content'} <ChevronRight size={15}/></button>{expanded&&<AdminReviews key={reportId} access={access} reportId={reportId}/>}</section>
}
function EmptyReports(){return <div className={styles.reportEmpty}><Flag size={32} aria-hidden="true"/><strong>No reports</strong><p>No reports match the current filters.</p></div>}
const evidenceLabels: Record<string, string> = { title:'Title', name:'Name', username:'Username', category:'Category', description:'Description', about:'About', priceCents:'Price', currency:'Currency', condition:'Condition', channel:'Listing channel', reviewerName:'Reviewer', subjectType:'Review subject', ratingUnits:'Rating', comment:'Comment', quickTags:'Quick tags', reviewedAt:'Reviewed at' }
function EvidenceSnapshot({ row, viewerId }: { row: ReportRow; viewerId: string }) {
  const fields = Object.entries(row.evidence).filter(([key,value]) => Object.prototype.hasOwnProperty.call(evidenceLabels,key) && value !== null && value !== undefined && value !== '')
  return <section className={styles.caseEvidence}><h3>Reported content snapshot</h3>{fields.length === 0 ? <p>No text snapshot available.</p> : <dl className={styles.evidenceFields}>{fields.map(([key,value]) => <div key={key}><dt>{evidenceLabels[key]}</dt><dd>{key === 'ratingUnits' && typeof value === 'number' ? `${value/2}/5` : key === 'priceCents' && typeof value === 'number' ? `${(value/100).toFixed(2)} ${typeof row.evidence.currency === 'string' ? row.evidence.currency : ''}`.trim() : Array.isArray(value) ? value.filter(v => typeof v === 'string').join(' · ') : typeof value === 'string' || typeof value === 'number' ? String(value) : 'Unavailable'}</dd></div>)}</dl>}{['photo','logo','avatar'].includes(row.reason) && <EvidencePhoto key={`${viewerId}:${row.id}`} row={row} viewerId={viewerId}/>}<p className={styles.intro}>Text is the saved report snapshot. Image evidence is stored separately only when a reported image was captured and verified.</p><details><summary>Identifiers and raw snapshot</summary><p>Report: {row.id}<br/>Target: {row.targetId}{row.photoId && <><br/>Photo: {row.photoId}</>}</p><pre>{JSON.stringify(row.evidence,null,2)}</pre></details></section>
}
type EvidenceReceipt = { reportId: string; viewerId: string; state: 'none' | 'legacy' | 'pending' | 'saved' | 'unavailable'; savedAt: string | null; sha256: string | null }
function EvidencePhoto({ row, viewerId }: { row: ReportRow; viewerId: string }) {
  const [data,setData]=useState<EvidenceReceipt|null>(null)
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [failed,setFailed]=useState(false)
  const [attempt,setAttempt]=useState(0)
  const path=`/api/admin/report-image?reportId=${row.id}`
  useEffect(()=>{
    let active=true
    setData(null);setError('');setBusy(true);setFailed(false)
    void marketplaceRequest<EvidenceReceipt>(path,attempt>0?'POST':'GET').then(result=>{
      if(!active)return
      if(result.reportId!==row.id||result.viewerId!==viewerId||!['none','legacy','pending','saved','unavailable'].includes(result.state))throw new Error('Invalid evidence receipt.')
      setData(result)
    }).catch(()=>{if(active)setError('Unable to load evidence. Please retry.')}).finally(()=>{if(active)setBusy(false)})
    return ()=>{active=false}
  },[path,row.id,viewerId,attempt])
  if(!['photo','logo','avatar'].includes(row.reason))return null
  return <div className={styles.photo}>{busy?<p>Checking saved image evidence…</p>:error?<><p role="alert">{error}</p><button type="button" onClick={()=>setAttempt(n=>n+1)}>Retry evidence</button></>:data?.state==='saved'?<>{failed?<><p role="alert">Saved image could not be loaded.</p><button type="button" onClick={()=>setAttempt(n=>n+1)}>Retry image</button></>:<a href={`${path}&image=1`} target="_blank" rel="noreferrer"><img src={`${path}&image=1`} alt="Saved reported image evidence" onError={()=>setFailed(true)}/></a>}<p>Verified saved copy{data.savedAt?` · ${date(data.savedAt)}`:''}</p><details><summary>Integrity record</summary><p>SHA-256: {data.sha256}</p></details></>:data?.state==='pending'?<><p>Original version recorded; image capture is pending.</p><button type="button" onClick={()=>setAttempt(n=>n+1)}>Retry capture</button></>:data?.state==='legacy'?<p>Historical report: no original image version was recorded. No verified image copy is available.</p>:<p>The original image is unavailable. A replacement will not be treated as evidence.</p>}</div>
}
// This is a UI-only local development screen, NOT an authentication mechanism.
// It never mounts the live console, creates a session, or invokes an admin API.
function LocalAdminPreview() {
  const [entered, setEntered] = useState(false)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [view, setView] = useState<View>('overview')
  const [status, setStatus] = useState<ReportStatus>('pending')
  const [kind, setKind] = useState<ReportKind | 'all'>('all')
  if (!entered) return <main className={styles.previewLogin}>
    <section className={styles.previewCard}>
      <div className={styles.brand}><span className={styles.logo}>UU</span><span>Admin Console<small>Usual &amp; Unusual</small></span></div>
      <div><p className={styles.eyebrow}>Local development</p><h1>Admin sign in</h1><p className={styles.intro}>UI preview only. This does not grant access to live data.</p></div>
      <form className={styles.previewForm} onSubmit={e => {
        e.preventDefault()
        const accepted = username.trim() === 'admin' && password === '123456'
        setPassword('')
        if (accepted) { setError(''); setEntered(true) }
        else setError('Incorrect preview credentials.')
      }}>
        <label>Username<input value={username} onChange={e => { setUsername(e.target.value); setError('') }} autoComplete="off" required /></label>
        <label>Password<input type="password" value={password} onChange={e => { setPassword(e.target.value); setError('') }} autoComplete="off" required /></label>
        {error && <p className={styles.error} role="alert">{error}</p>}
        <ShiningButton type="submit" onClick={() => undefined} variant="purple" widthMode="full">Sign in</ShiningButton>
      </form>
      <a className={styles.previewLink} href="/admin">Open administrator sign in</a>
    </section>
  </main>
  return <div className={styles.shell}>
    <aside className={styles.sidebar}>
      <div className={styles.brand}><span className={styles.logo}>UU</span><span>Admin Console<small>Usual &amp; Unusual</small></span></div>
      <nav aria-label="Admin navigation">{(['overview','reports','reviews','content-safety','listings','shops','users','audit','permissions'] as View[]).map(v => { const Icon = icons[v]; return <button type="button" key={v} aria-current={view === v ? 'page' : undefined} className={styles.navItem} onClick={() => setView(v)}><Icon width={20} height={20}/><span>{viewNames[v]}</span>{view === v && <ChevronRight size={15}/>}</button> })}</nav>
      <a className={styles.back} href="/admin"><ArrowRight size={18}/> Live administrator sign in</a>
    </aside>
    <main className={styles.main}>
      <header className={styles.header}><div><p className={styles.eyebrow}>Local development · UI preview</p><h1>{viewNames[view]}</h1></div><ShiningButton variant="outline" size="compact" showArrow={false} onClick={() => { setEntered(false); setUsername(''); setPassword(''); setView('overview') }}>Sign out</ShiningButton></header>
      <section className={styles.panel}><h2>Preview mode</h2><p>Live records and moderation actions require an independent administrator account and database permissions. No live admin data has been requested.</p><a href="/admin">Open live console <ArrowRight size={16}/></a></section>
      {view === 'overview' && <><div className={styles.stats}>{['Pending reports','Upheld reports','Dismissed reports','Profiles','Shops','Total listings','Available listings','Listing favorites','Shop favorites','Total reviews','Visible reviews','Visible written comments','Visible review replies'].map(label => <article className={styles.stat} key={label}><span>{label}</span><strong aria-label="Live data unavailable">—</strong></article>)}</div><p className={styles.intro}>Sign in to the live Admin Console to load growth and membership charts.</p></>}
      {view === 'reports' && <><ReportStatusCards totals={null} status={status} onChange={setStatus}/><section className={styles.panel}><div className={styles.filters}><AdminFilterSelect label="Status" value={status} onChange={value => setStatus(value as ReportStatus)} options={[{value:'pending',label:'Pending'},{value:'upheld',label:'Upheld'},{value:'dismissed',label:'Dismissed'}]}/><AdminFilterSelect label="Target" value={kind} onChange={value => setKind(value as ReportKind | 'all')} options={[{value:'all',label:'All targets'},{value:'shop',label:'Shop'},{value:'seller',label:'Seller'},{value:'product',label:'Product'},{value:'review',label:'Review'}]}/></div><p>Live report records are not loaded in this preview.</p></section></>}
      {view === 'reviews' && <ReviewPreview/>}
      {view === 'content-safety' && <section className={styles.panel}><h2>Content safety</h2><p>Preview only. Held text is available only in the live administrator console.</p></section>}
      {isDirectory(view) && <DirectoryPreview kind={view}/>} 
      {view === 'audit' && <AuditPreview/>}
      {view === 'permissions' && <section className={styles.panel}><h2>Your permissions</h2><p>Preview only. No administrator, moderator or auditor permissions have been granted.</p></section>}
    </main>
  </div>
}

export default function AdminConsole(props: { gate: string; actor?: string; username?: string }) {
  if (process.env.NODE_ENV === 'development' && props.gate === 'local-preview') return <LocalAdminPreview />
  if (props.gate !== 'allowed' || !props.actor || !reportUuid(props.actor) || !props.username) return <AdminSignIn gate={props.gate}/>
  return <LiveAdminConsole actor={props.actor} username={props.username} />
}

// Session revalidation uses the uncached server transport; cache writes may be in flight.
const adminSessionTransport = marketplaceRequest

function LiveAdminConsole({ actor, username }: { actor: string; username: string }) {
  const cache = useMemo(() => createAdminReadCache(actor), [actor])
  const marketplaceRequest = cache.request
  const [checkingSession,setCheckingSession] = useState(false)
  const [concealingSession,setConcealingSession] = useState(false)
  const [signingOut,setSigningOut] = useState(false)
  const signOutPending = useRef(false)
  const [overview, setOverview] = useState<AdminOverview | null>(null)
  const [view, setView] = useState<View>('overview')
  const [status, setStatus] = useState<ReportStatus>('pending')
  const [kind, setKind] = useState<ReportKind | 'all'>('all')
  const [stack, setStack] = useState<(AdminCursor | null)[]>([null])
  const [reports, setReports] = useState<AdminPage<ReportRow> | null>(null)
  const [selected, setSelected] = useState('')
  const [expandedCase, setExpandedCase] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [epoch, setEpoch] = useState(0)
  const [sessionEnded, setSessionEnded] = useState(false)
  const request = useRef(0)
  const mutation = useRef(false)
  const reopenAfterDecision = useRef<{id:string;status:ReportStatus}|null>(null)
  const identity = useRef(actor)
  identity.current = actor
  const lastAccess = useRef<AdminAccess | null>(null)
  if (overview?.access.viewerId === actor) lastAccess.current = overview.access
  const cursor = stack[stack.length - 1]
  const clearView = useCallback(() => { reopenAfterDecision.current=null; ++request.current; setReports(null); setSelected(''); setExpandedCase(''); setNote(''); setNotice(''); setError('') }, [])
  const clear = useCallback(() => { cache.clear(); clearView(); setOverview(null) }, [cache,clearView])
  const refresh = useCallback(() => { clear(); setEpoch(v => v + 1) }, [clear])
  useEffect(() => {
    let active = true
    let version = 0
    let hiddenAt: number | null = null
    let deadline: ReturnType<typeof setTimeout> | undefined
    const cancelDeadline = () => { if (deadline !== undefined) { clearTimeout(deadline); deadline=undefined } }
    const end = () => { ++version; cancelDeadline(); clear(); setSessionEnded(true); setCheckingSession(false); setConcealingSession(false) }
    const storage = (event: StorageEvent) => { if (event.key === 'uu-admin-session-ended') end() }
    const visibility = () => {
      const check = ++version
      cancelDeadline()
      // A routine short tab switch keeps the previously authorized snapshot painted,
      // but inert until both fresh server checks pass. Long/unknown absence stays concealed.
      setCheckingSession(true)
      const expected = lastAccess.current
      if (document.visibilityState === 'hidden') {
        if (hiddenAt === null) hiddenAt = Date.now()
        setConcealingSession(!expected)
        return
      }
      const elapsed = hiddenAt === null ? Infinity : Date.now() - hiddenAt
      setConcealingSession(!expected || elapsed < 0 || elapsed > 60_000)
      const current = () => active && check === version
      deadline = setTimeout(() => { if (current()) end() }, 8_000)
      void (async () => {
        const receipt = await adminSessionTransport<{actor:string;username:string}>('/api/admin/session','GET')
        if (!current()) return
        if (receipt.actor !== actor || receipt.username !== username) { end(); return }
        // The identity receipt alone does not prove that the administrator's grants are unchanged.
        const info = await adminSessionTransport<AdminOverview>('/api/admin/console?view=overview','GET')
        if (!current()) return
        const next = info?.access
        if (!next || next.viewerId !== actor || !['administrator','auditor','report_moderator'].includes(next.role) || typeof next.reports !== 'boolean' || typeof next.audit !== 'boolean' || typeof next.platform !== 'boolean' || (expected && adminAccessKey(expected) !== adminAccessKey(next)) || (lastAccess.current && adminAccessKey(lastAccess.current) !== adminAccessKey(next))) { end(); return }
        lastAccess.current = next
        hiddenAt = null
        cancelDeadline()
        setConcealingSession(false)
        setCheckingSession(false)
      })().catch(() => { if (current()) end() })
    }
    const pageShow = (event: PageTransitionEvent) => { if (event.persisted) end() }
    window.addEventListener('uu-admin-session-ended', end)
    window.addEventListener('storage', storage)
    window.addEventListener('pageshow', pageShow)
    document.addEventListener('visibilitychange', visibility)
    return () => { active=false; ++version; cancelDeadline(); cache.clear(); window.removeEventListener('uu-admin-session-ended',end); window.removeEventListener('storage',storage); window.removeEventListener('pageshow',pageShow); document.removeEventListener('visibilitychange',visibility) }
  }, [actor, username, cache, clear])
  const signOut = async () => {
    if (signOutPending.current) return
    signOutPending.current=true; setSigningOut(true); setError('')
    try {
      const receipt=await marketplaceRequest<{signedOut:boolean}>('/api/admin/session','DELETE')
      if (receipt?.signedOut!==true) throw new Error('Unable to confirm sign out.')
      clear(); setSessionEnded(true)
      window.dispatchEvent(new Event('uu-admin-session-ended'))
      try { localStorage.setItem('uu-admin-session-ended',String(Date.now())) } catch { /* no stored credentials */ }
      window.location.replace('/admin')
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to sign out. Please retry.'); signOutPending.current=false; setSigningOut(false) }
  }
  useEffect(() => {
    const serial = ++request.current
    if (!actor || sessionEnded) { setOverview(null); setReports(null); setLoading(false); return }
    const overviewPath='/api/admin/console?view=overview'
    const query = new URLSearchParams({ view, status, kind })
    if (cursor) { query.set('at',cursor.at); query.set('id',cursor.id) }
    const reportPath=`/api/admin/console?${query}`
    const cachedInfo=cache.peek<AdminOverview>(overviewPath)
    const cachedReports=view==='reports'&&cachedInfo?.access.reports ? cache.peek<AdminPage<ReportRow>>(reportPath) : undefined
    setOverview(cachedInfo??null);setReports(cachedReports??null);setSelected('');setExpandedCase('');setNote('');setError('')
    setLoading(!cachedInfo || (view==='reports'&&!cachedReports))
    const current = () => serial === request.current && identity.current === actor
    async function load() {
      try {
        // Show a short-lived same-actor cache immediately, but recheck the actual
        // overview and permissions on every navigation before accepting new data.
        const info = await marketplaceRequest<AdminOverview>(overviewPath, 'GET', undefined, true)
        if (!current()) return
        if (info.access.viewerId !== actor) throw new Error('Account changed. Reload this page.')
        if (cachedInfo && adminAccessKey(cachedInfo.access)!==adminAccessKey(info.access)) { setReports(null); setLoading(true) }
        if (!allowed(view,info.access)) { setOverview(info);setReports(null);setView('overview'); setStack([null]); return }
        if (view === 'reports') {
          const data = await marketplaceRequest<AdminPage<ReportRow>>(reportPath, 'GET')
          if (!current()) return
          if (data.access.viewerId !== actor || !data.access.reports || adminAccessKey(data.access)!==adminAccessKey(info.access)) throw new Error('Report access changed.')
          setReports(data)
          const reopen=reopenAfterDecision.current
          if(reopen && reopen.status===status){
            reopenAfterDecision.current=null
            if(data.rows.some(row=>row.id===reopen.id&&row.status===status)) setExpandedCase(reopen.id)
            else setNotice('Decision recorded. Use the selected status and pagination to find the case.')
          }
        }
        if (current()) setOverview(info)
      } catch (failure) { if (current()) { cache.clear();setOverview(null); setReports(null); setError(failure instanceof Error ? failure.message : 'Unable to load admin data.') } }
      finally { if (current()) setLoading(false) }
    }
    void load()
    return () => { ++request.current }
  }, [actor, cache, marketplaceRequest, sessionEnded, view, status, kind, cursor, epoch])
  const access = !sessionEnded && overview && overview.access.viewerId === actor ? overview.access : null
  const [contactRecipient,setContactRecipient] = useState<string | undefined>(undefined)
  const switchView = (v: View) => { if(v===view||busy||checkingSession)return;clearView(); setContactRecipient(undefined); setView(v); setStack([null]) }
  const contactUser = (id:string) => { if(!access||!canWriteCommunications(access)||!reportUuid(id)||busy)return;clearView();setContactRecipient(id);setView('communications');setStack([null]) }
  const changeReportStatus = (value:ReportStatus) => { if(value===status||busy)return; clearView();setStatus(value);setStack([null]) }
  const changeReportKind = (value:ReportKind|'all') => { if(value===kind||busy)return;clearView();setKind(value);setStack([null]) }
  const decide = async (decision: 'upheld' | 'dismissed') => {
    if (!actor || !access?.reports || !selected || !reports?.rows.some(row => row.id === selected && row.status === 'pending') || !validReportText(note) || !note.trim() || mutation.current) return
    mutation.current = true; setBusy(true); setError(''); setNotice('')
    const serial = request.current
    try {
      const receipt=await marketplaceRequest<{reportId:string;status:ReportStatus}>('/api/admin/console','POST',{ viewerId: actor, reportId: selected, decision, note: note.trim() })
      if(receipt.reportId!==selected||receipt.status!==decision)throw new Error('Unable to confirm decision. Refresh the queue.')
      if (serial === request.current && identity.current === actor) { refresh(); reopenAfterDecision.current={id:selected,status:decision};setStatus(decision);setStack([null]);setNotice('Decision recorded.') }
    } catch (failure) { if (serial === request.current && identity.current === actor) setError(failure instanceof Error ? failure.message : 'Unable to record decision.') }
    finally { mutation.current = false; setBusy(false) }
  }
  const next = reports?.next
  if (sessionEnded) return <main className={styles.previewLogin}><section className={styles.previewCard}><h1>Administrator session ended</h1><p>Sign in again to continue.</p><ShiningButton variant="purple" onClick={()=>window.location.replace('/admin')}>Sign in</ShiningButton></section></main>
  return <AdminReadCacheContext.Provider value={cache}><div className={styles.shell}>
    <aside className={styles.sidebar}>
      <div className={styles.brand}><span className={styles.logo}>UU</span><span>Admin Console<small>Usual &amp; Unusual</small></span></div>
      {access && <nav aria-label="Admin navigation" ref={node => { if (node) node.inert = checkingSession }}>{(['overview','reports','reviews','content-safety','listings','shops','users','financial','communications','audit','permissions'] as View[]).filter(v => allowed(v,access)).map(v => { const Icon = icons[v]; return <button type="button" key={v} aria-current={view === v ? 'page' : undefined} disabled={busy} className={styles.navItem} onClick={() => switchView(v)}><Icon width={20} height={20}/><span>{viewNames[v]}</span>{view === v && <ChevronRight size={15}/>}</button> })}</nav>}
      <div className={styles.operatorFooter}><span className={styles.operatorName}>{username}<small>{access?.role.replace(/_/g,' ') || 'Administrator session'}</small></span><ShiningButton variant="outline" size="compact" showArrow={false} loading={signingOut} disabled={signingOut||busy} onClick={()=>void signOut()}><LogOut size={16}/> Sign out</ShiningButton></div>
    </aside>
    <main className={styles.main}>
      <header className={styles.header}><div><p className={styles.eyebrow}>Platform management</p><h1>{access ? viewNames[view] : 'Admin Console'}</h1></div><div className={styles.headerActions}>{access && <span className={styles.role}>{access.role.replace(/_/g,' ')}</span>}{concealingSession && <span role="status" className={styles.metricNote}>Verifying session…</span>}<span style={{display:"inline-flex"}} ref={node => { if (node) node.inert = checkingSession }}><ShiningButton size="compact" variant="purple" showArrow={false} disabled={busy || signingOut || loading} loading={loading} onClick={()=>{if(!checkingSession)refresh()}}><RefreshCw size={16}/> Refresh</ShiningButton></span></div></header>
      <div aria-busy={checkingSession || undefined} aria-hidden={concealingSession || undefined} ref={node => { if (node) node.inert = checkingSession }} style={concealingSession ? {visibility:'hidden',opacity:0} : undefined}>
      {loading && <div aria-busy="true" aria-label="Loading admin data" className={styles.stats}><Skeleton className={styles.skeleton}/><Skeleton className={styles.skeleton}/><Skeleton className={styles.skeleton}/></div>}
      {error && <div className={styles.error} role="alert">{error}</div>}
      {notice && <p className={styles.notice} role="status">{notice}</p>}
      {!checkingSession && !access && !loading && !error && <section className={styles.panel}><p>Checking your admin access.</p></section>}
      {access && overview && <>
        {view === 'overview' && <><AdminOverviewDashboard key={adminAccessKey(access)+'-'+epoch} overview={overview}/><section className={styles.metricPanel}><h2>Other platform totals</h2><div className={styles.overviewDetails}>{overview.reports && ([['Upheld reports',overview.reports.upheld],['Dismissed reports',overview.reports.dismissed]] as const).map(([label,n]) => <article className={styles.stat} key={label}><span>{label}</span><strong>{count(n)}</strong></article>)}{overview.platform && ([['Listing favorites',overview.platform.listingFavorites],['Shop favorites',overview.platform.shopFavorites],['Total reviews',overview.platform.totalReviews],['Visible reviews',overview.platform.visibleReviews],['Visible written comments',overview.platform.writtenComments],['Visible review replies',overview.platform.reviewReplies]] as const).map(([label,n]) => <article className={styles.stat} key={label}><span>{label}</span><strong>{count(n)}</strong></article>)}</div><p className={styles.metricNote}>Favorites count saved listings and shops, not unique users. Report counts exclude cases you cannot review.</p></section></>}
        {view === 'reports' && reports && <>
          <ReportStatusCards totals={overview.reports} status={status} onChange={changeReportStatus} disabled={busy}/>
          <section className={styles.panel}>
            <div className={styles.filters}>
              <AdminFilterSelect label="Status" value={status} disabled={busy} onChange={value=>changeReportStatus(value as ReportStatus)} options={reportStatuses.map(({value,label})=>({value,label}))}/>
              <AdminFilterSelect label="Target" value={kind} disabled={busy} onChange={value=>changeReportKind(value as ReportKind|'all')} options={[{value:'all',label:'All targets'},{value:'shop',label:'Shop'},{value:'seller',label:'Seller'},{value:'product',label:'Product'},{value:'review',label:'Review'}]}/>
            </div>
            <p className={styles.intro}>{reports.rows.length} {reports.rows.length===1?'report':'reports'} on this page{status==='pending'?' · Oldest pending cases first':''}. Status totals cover all targets you can review. Decisions do not automatically remove content.</p>
            {!reports.rows.length && <EmptyReports/>}
            <div className={styles.reportList}>{reports.rows.map(row=>{
              const Icon=reportTargetIcons[row.targetKind]||Flag
              return <article className={styles.reportCase} key={row.id}>
                <button type="button" className={styles.reportCaseHeader} aria-expanded={expandedCase === row.id} aria-controls={`report-case-${row.id}`} disabled={busy} onClick={()=>{setExpandedCase(expandedCase===row.id?'':row.id);setSelected('');setNote('')}}>
                  <span className={styles.reportCaseIcon}><Icon width={22} height={22}/></span>
                  <span className={styles.reportCaseHeading}><span className={styles.eyebrow}>{row.targetKind} · {date(row.createdAt)}</span><strong>{row.targetName}</strong><span className={styles.reportCaseReason}>{reportReasons[row.targetKind].find(([value])=>value===row.reason)?.[1]||row.reason}</span></span>
                  <span className={styles.role}>{row.status}</span><ChevronRight className={styles.reportChevron} size={18}/>
                </button>
                {expandedCase === row.id && <div className={styles.reportCaseDetail} id={`report-case-${row.id}`}>
                  <h3>Reporter statement</h3><p className={styles.reportStatement}>{row.details || 'No additional details.'}</p>
                  <EvidenceSnapshot row={row} viewerId={access.viewerId}/>
                  {row.targetKind !== 'review' && access.platform && access.reports && <ReportTarget key={row.id} access={access} reportId={row.id} targetId={row.targetId} targetKind={row.targetKind}/>}
                  {row.targetKind === 'review' && access.platform && access.reports && <ReportReviewComparison key={row.id} access={access} reportId={row.id}/>}
                  {row.status === 'pending' ? selected === row.id ? <div className={styles.decision}><label>Decision note (required)<textarea value={note} maxLength={1000} placeholder="Enter the reason for your decision..." disabled={busy} onChange={e=>setNote(e.target.value)}/></label><div className={styles.reportDecisionActions}><ShiningButton variant="outline" showArrow={false} disabled={busy} onClick={()=>{setSelected('');setNote('')}}>Cancel</ShiningButton><span className={styles.reportActionSpacer}/><ShiningButton variant="outline" showArrow={false} disabled={busy||!note.trim()||!validReportText(note)} loading={busy} onClick={()=>void decide('dismissed')}>Dismiss</ShiningButton><ShiningButton variant="red" showArrow={false} disabled={busy||!note.trim()||!validReportText(note)} loading={busy} onClick={()=>void decide('upheld')}>Uphold</ShiningButton></div></div> : <div className={styles.reportDecisionActions}><span className={styles.reportActionSpacer}/><ShiningButton variant="purple" size="compact" disabled={busy} onClick={()=>{setSelected(row.id);setNote('')}}>Review report</ShiningButton></div> : <section className={styles.reportDecisionReceipt}><h3>Decision: {row.status}</h3><p className={styles.details}>{row.note}</p><p className={styles.metricNote}>Recorded in Audit Log{row.decidedAt&&` · ${date(row.decidedAt)}`}</p></section>}
                  {row.status !== 'pending' && access.reports && <AdminReportCommunication key={row.id+access.viewerId} reportId={row.id} viewerId={access.viewerId} status={row.status} platform={access.platform}/> }
                  {row.status === 'upheld' && row.targetKind === 'product' && access.platform && access.reports && <AdminListingModeration key={'listing-moderation-'+row.id+access.viewerId} reportId={row.id} viewerId={access.viewerId} targetId={row.targetId}/>}
                  {row.status === 'upheld' && (row.targetKind === 'shop' || row.targetKind === 'seller') && access.platform && access.reports && <AdminSubjectModeration key={'subject-moderation-'+row.id+access.viewerId} reportId={row.id} viewerId={access.viewerId} targetId={row.targetId} targetKind={row.targetKind}/>}
                  {row.status === 'upheld' && access.platform && access.reports && <AdminRemediationMail key={row.id+access.viewerId} reportId={row.id} viewerId={access.viewerId}/>}
                </div>}
              </article>
            })}</div>
          </section>
        </>}
        {view === 'reviews' && access.platform && <AdminReviews key={adminAccessKey(access)+'-'+epoch} access={access}/>}
        {view === 'content-safety' && access.reports && <AdminContentSafetyReviews key={'content-safety-'+adminAccessKey(access)+'-'+epoch} access={access}/>}
        {isDirectory(view) && access.platform && <AdminDirectory key={adminAccessKey(access)+'-'+view+'-'+epoch} kind={view} access={access} onContact={canWriteCommunications(access)?contactUser:undefined}/>}
        {view === 'financial' && canReadFinancial(access) && <AdminFinancial key={'financial-'+adminAccessKey(access)+'-'+epoch} access={access}/>}
        {view === 'communications' && canReadCommunications(access) && <AdminCommunications key={'communications-'+adminAccessKey(access)+'-'+epoch+'-'+(contactRecipient||'')} access={access} initialRecipientId={contactRecipient}/>}
        {view === 'audit' && access.audit && <AdminAudit key={'audit-'+adminAccessKey(access)+'-'+epoch} access={access}/>}
        {view === 'permissions' && <section className={styles.panel}><h2>Your permissions</h2><p>Current role: {access.role.replace(/_/g,' ')}</p><dl className={styles.permissions}><dt>Platform totals and review moderation</dt><dd>{access.platform ? 'Allowed' : 'Not granted'}</dd><dt>Review reports and record decisions</dt><dd>{access.reports ? 'Allowed' : 'Not granted'}</dd><dt>Read moderation audit log</dt><dd>{access.audit ? 'Allowed' : 'Not granted'}</dd><dt>Read financial monitoring</dt><dd>{canReadFinancial(access) ? 'Allowed' : 'Not granted'}</dd></dl><p className={styles.intro}>Grants and revocations are separately authorized database operations. No self-service privilege changes.</p></section>}
        {(view === 'reports' && reports && (stack.length>1||next)) && <div className={styles.pagination}><ShiningButton variant="outline" showArrow={false} disabled={busy || stack.length===1} onClick={() => {clearView();setStack(s=>s.slice(0,-1))}}>Previous</ShiningButton><span>Page {stack.length}</span><ShiningButton variant="outline" showArrow={false} disabled={busy || !next} onClick={() => {if(next){clearView();setStack(s=>[...s,next])}}}>Next</ShiningButton></div>}
      </>}
      </div>
    </main>
  </div></AdminReadCacheContext.Provider>
}

// The page serializes no report data. Every data request rechecks the authenticated DB grant.
export const getServerSideProps: GetServerSideProps = async ({ req, res, query }) => {
  res.setHeader('Cache-Control','private, no-store, max-age=0')
  res.setHeader('X-Robots-Tag','noindex, nofollow')
  if (query.preview !== undefined) {
    const { allowAdminPreview } = await import('@/lib/server/admin-preview')
    if (!allowAdminPreview(process.env.NODE_ENV, query.preview, req.headers.host, req.socket.remoteAddress)) return { notFound: true }
    return { props: { gate: 'local-preview' } }
  }
  try {
    const { createAdminClient } = await import('@/lib/supabase/server')
    const { verifyAdminAccess } = await import('@/lib/server/admin-auth')
    const { ListingApiError } = await import('@/lib/listing-validation')
    try {
      const identity = await verifyAdminAccess(createAdminClient({req,res}))
      return {props:{gate:'allowed',...identity}}
    } catch (error) {
      return {props:{gate:error instanceof ListingApiError && error.status===401?'sign-in':error instanceof ListingApiError && error.status===403?'denied':'unavailable'}}
    }
  } catch { return {props:{gate:'unavailable'}} }
}
