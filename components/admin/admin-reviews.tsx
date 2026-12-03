import { useEffect, useRef, useState } from 'react'
import ShiningButton from '@/components/animata/button/shining-button'
import AdminFilterSelect from '@/components/admin/admin-filter-select'
import { useAdminReadCache } from '@/lib/admin-read-cache'
import { validReportText } from '@/lib/shop-report'
import type { AdminAccess, AdminCursor, AdminPage } from '@/lib/admin-console'
import styles from './admin-console.module.css'

type Row = { id:string; subjectType:string; status:'visible'|'hidden'|'removed'; reviewedAt:string; ratingUnits:number; comment:string|null; quickTags:unknown; reviewerName:string; sellerName:string; targetName:string; photoIds:string[] }
type Audit = {id:string;reviewId:string;actorId:string;previousStatus:string;nextStatus:string;note:string;createdAt:string}
const date = (v:string) => new Date(v).toLocaleString('en-CA',{timeZone:'America/Toronto'})
export function ReviewPreview(){return <section className={styles.panel}><h2>Reviews</h2><p>Live review moderation uses the verified administrator account. This preview does not load records or issue changes.</p><div className={styles.filters}><AdminFilterSelect label="Status" defaultValue="all" options={[{value:'all',label:'All'},{value:'visible',label:'Visible'},{value:'hidden',label:'Hidden'},{value:'removed',label:'Removed (legacy)'}]}/><AdminFilterSelect label="Subject" defaultValue="all" options={[{value:'all',label:'All subjects'},{value:'shop',label:'Shop'},{value:'shop_product',label:'Shop product'},{value:'resale_seller',label:'Resale seller'},{value:'resale_product',label:'Resale product'}]}/></div></section>}
function Photo({reviewId,photoId}:{reviewId:string;photoId:string}) { const [failed,setFailed]=useState(false);return failed?<span>Original photo unavailable.</span>:<img loading="lazy" src={`/api/admin/review-photo?reviewId=${reviewId}&photoId=${photoId}`} alt="Attached review photo" onError={()=>setFailed(true)}/> }
export default function AdminReviews({access,auditOnly=false,reportId}:{access:AdminAccess;auditOnly?:boolean;reportId?:string}) {
 const cache=useAdminReadCache(),marketplaceRequest=cache.request
 const actor=access.viewerId
 const [status,setStatus]=useState('all'),[kind,setKind]=useState('all'),[stack,setStack]=useState<(AdminCursor|null)[]>([null]),[epoch,setEpoch]=useState(0)
 const [data,setData]=useState<AdminPage<Row|Audit>|null>(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[loading,setLoading]=useState(false),[busy,setBusy]=useState(false)
 const [selected,setSelected]=useState<Row|null>(null),[note,setNote]=useState('')
 const [expanded,setExpanded]=useState('')
 const sequence=useRef(0),mutating=useRef(false),command=useRef<{key:string;id:string}|null>(null)
 const cursor=stack[stack.length-1]
 const reset=()=>{++sequence.current;setData(null);setSelected(null);setExpanded('');setNote('');setError('');setNotice('');command.current=null}
 useEffect(()=>{
  const serial=++sequence.current;setError('');setSelected(null);setExpanded('');setNote('')
  const query=new URLSearchParams({view:auditOnly?'audit':'reviews',status,kind});if(reportId) query.set('reportId',reportId);else if(cursor){query.set('at',cursor.at);query.set('id',cursor.id)}
  const path=`/api/admin/reviews?${query}`,cached=cache.peek<AdminPage<Row|Audit>>(path)
  setData(cached??null);setLoading(!cached)
  void marketplaceRequest<AdminPage<Row|Audit>>(path,'GET').then(result=>{if(serial!==sequence.current)return;if(result.access.viewerId!==actor||!(auditOnly?result.access.audit:result.access.platform))throw new Error('Admin permission changed.');setData(result)}).catch(e=>{if(serial===sequence.current)setError(e instanceof Error?e.message:'Unable to load reviews.')}).finally(()=>{if(serial===sequence.current)setLoading(false)})
  return ()=>{++sequence.current}
 },[actor,auditOnly,reportId,status,kind,cursor,epoch,cache,marketplaceRequest])
 const update=async()=>{
  if(!selected||selected.status==='removed'||!validReportText(note)||!note.trim()||mutating.current||!access.platform)return
  const expected=selected.status,next=expected==='visible'?'hidden':'visible',key=JSON.stringify([actor,selected.id,expected,next,note.trim()])
  if(!command.current||command.current.key!==key)command.current={key,id:crypto.randomUUID()}
  const actionId=command.current.id,serial=sequence.current
  mutating.current=true;setBusy(true);setError('');setNotice('')
  try{
   await marketplaceRequest('/api/admin/reviews','POST',{viewerId:actor,reviewId:selected.id,actionId,expected,next,note:note.trim()})
   if(serial===sequence.current){reset();setStack([null]);setEpoch(v=>v+1);setNotice('Review action recorded. Public rating summary reflects visible reviews only.')}
  }catch(e){if(serial===sequence.current)setError(e instanceof Error?e.message:'Unable to record review action.')}
  finally{mutating.current=false;setBusy(false)}
 }
 if(!(auditOnly?access.audit:access.platform))return null
 return <section className={styles.panel}>
  <div className={styles.reportHeader}><div><h2>{auditOnly?'Review action audit':reportId?'Current reported review':'Reviews'}</h2><p className={styles.intro}>{auditOnly?'Recorded review status transitions.':'Hide or restore inappropriate reviews; the original rating, text and photo records are retained.'}</p></div><ShiningButton variant="outline" size="compact" showArrow={false} disabled={busy||loading} onClick={()=>{cache.clear();reset();setEpoch(v=>v+1)}}>Refresh</ShiningButton></div>
  {!auditOnly&&!reportId&&<div className={styles.filters}><AdminFilterSelect label="Status" value={status} disabled={busy} onChange={value=>{reset();setStatus(value);setStack([null])}} options={[{value:'all',label:'All'},{value:'visible',label:'Visible'},{value:'hidden',label:'Hidden'},{value:'removed',label:'Removed (legacy)'}]}/><AdminFilterSelect label="Subject" value={kind} disabled={busy} onChange={value=>{reset();setKind(value);setStack([null])}} options={[{value:'all',label:'All subjects'},{value:'shop',label:'Shop'},{value:'shop_product',label:'Shop product'},{value:'resale_seller',label:'Resale seller'},{value:'resale_product',label:'Resale product'}]}/></div>}
  {error&&<p className={styles.error} role="alert">{error}</p>}{notice&&<p className={styles.notice} role="status">{notice}</p>}{loading&&<p aria-busy="true">Loading…</p>}
  {data&&data.access.viewerId===actor&&<>{!data.rows.length&&<p>No accessible records in this view.</p>}
   {auditOnly? <div className={styles.tableWrap}><table><thead><tr><th>When (Toronto)</th><th>Review ID</th><th>Action</th><th>Administrator ID</th><th>Reason</th></tr></thead><tbody>{(data.rows as Audit[]).map(r=><tr key={r.id}><td>{date(r.createdAt)}</td><td>{r.reviewId}</td><td>{r.previousStatus} → {r.nextStatus}</td><td>{r.actorId}</td><td>{r.note}</td></tr>)}</tbody></table></div>:(data.rows as Row[]).map(r=><article className={styles.reviewRecord} key={r.id}>
    <div className={styles.reviewRecordHeader}>
      <div className={styles.reviewRecordTitle}><span className={styles.eyebrow}>{r.subjectType.replace(/_/g,' ')} · {date(r.reviewedAt)}</span><h2>{r.targetName}</h2><p>{r.reviewerName} → {r.sellerName} · {r.ratingUnits/2}/5</p></div>
      <div className={styles.reviewHeaderActions}><span className={styles.role}>{r.status}</span><button type="button" className={styles.caseToggle} aria-expanded={expanded===r.id} aria-controls={`review-content-${r.id}`} disabled={busy} onClick={()=>{setExpanded(expanded===r.id?'':r.id);setSelected(null);setNote('');command.current=null}}>{reportId?(expanded===r.id?'Hide photos':'View photos'):(expanded===r.id?'Close content':'View content')}</button></div>
    </div>
    {expanded!==r.id&&!reportId&&<p className={styles.reviewExcerpt}>{r.comment ? (r.comment.length>100 ? r.comment.slice(0,100)+'…' : r.comment) : 'No written comment.'} · {r.photoIds.length} photo{r.photoIds.length===1?'':'s'}</p>}
    {(expanded===r.id || reportId)&&<div className={styles.reviewDetailGrid} id={`review-content-${r.id}`}>
      <section className={styles.reviewContent}><h3>Review content</h3><div className={styles.reviewRating}><strong>{r.ratingUnits/2}<small> / 5</small></strong><span>Rating</span></div><p className={styles.reviewText}>{r.comment || 'No written comment.'}</p>
        {Array.isArray(r.quickTags)&&r.quickTags.length>0&&<div className={styles.reviewTags}>{r.quickTags.filter(t=>typeof t==='string').map((t,i)=><span key={i}>{t}</span>)}</div>}
        <h3>Photos ({r.photoIds.length})</h3>{expanded===r.id&&r.photoIds.length>0&&<div className={styles.reviewPhotos}>{r.photoIds.map(id=><Photo key={id} reviewId={r.id} photoId={id}/>)}</div>}{!r.photoIds.length&&<p className={styles.intro}>No attached photos.</p>}{expanded!==r.id&&r.photoIds.length>0&&<p className={styles.intro}>Open content to load attached photos.</p>}
      </section>
      <section className={styles.reviewContext}><h3>Review information</h3><dl className={styles.reviewInfo}><div><dt>Reviewer</dt><dd>{r.reviewerName}</dd></div><div><dt>Seller</dt><dd>{r.sellerName}</dd></div><div><dt>Subject</dt><dd>{r.subjectType.replace(/_/g,' ')}</dd></div><div><dt>Reviewed at (Toronto)</dt><dd>{date(r.reviewedAt)}</dd></div><div><dt>Status</dt><dd>{r.status}</dd></div></dl><details><summary>Review identifier</summary><p>{r.id}</p></details></section>
    </div>}
    <div className={styles.reviewActionFooter}>
      {selected?.id===r.id?<div className={styles.decision}><label>{r.status==='visible'?'Reason for hiding':'Reason for restoring'} (required)<textarea maxLength={1000} value={note} disabled={busy} onChange={e=>setNote(e.target.value)}/></label><div className={styles.reportDecisionActions}><ShiningButton variant="outline" showArrow={false} disabled={busy} onClick={()=>{setSelected(null);setNote('');command.current=null}}>Cancel</ShiningButton><span className={styles.reportActionSpacer}/><ShiningButton variant={r.status==='visible'?'red':'purple'} showArrow={false} loading={busy} disabled={busy||!note.trim()} onClick={()=>void update()}>{r.status==='visible'?'Confirm hide':'Confirm restore'}</ShiningButton></div></div>:r.status!=='removed'&&<ShiningButton size="compact" variant={r.status==='visible'?'red':'purple'} showArrow={false} disabled={busy} onClick={()=>{setExpanded(r.id);setSelected(r);setNote('');command.current=null}}>{r.status==='visible'?'Hide review':'Restore review'}</ShiningButton>}
    </div>
   </article>)}
   {!reportId&&(stack.length>1||data.next)&&<div className={styles.pagination}><ShiningButton variant="outline" showArrow={false} disabled={busy||stack.length===1} onClick={()=>{reset();setStack(s=>s.slice(0,-1))}}>Previous</ShiningButton><span>Page {stack.length}</span><ShiningButton variant="outline" showArrow={false} disabled={busy||!data.next} onClick={()=>{if(data.next){const next=data.next;reset();setStack(s=>[...s,next])}}}>Next</ShiningButton></div>}
  </>}
 </section>
}
