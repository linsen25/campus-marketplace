import { useEffect, useState } from 'react'
import ShiningButton from '@/components/animata/button/shining-button'
import AdminFilterSelect from './admin-filter-select'
import AdminListingModeration from './admin-listing-moderation'
import AdminSubjectModeration from './admin-subject-moderation'
import { useAdminReadCache } from '@/lib/admin-read-cache'
import type { AdminAccess, AdminCursor } from '@/lib/admin-console'
import { validModerationReportPage } from '@/lib/admin-moderation-directory'
import type { ModerationReportPage, ModerationTargetKind } from '@/lib/admin-moderation-directory'
import styles from './admin-console.module.css'

export default function DirectoryModeration({access,targetId,targetKind,name,onClose,onChanged}:{access:AdminAccess;targetId:string;targetKind:ModerationTargetKind;name:string;onClose:()=>void;onChanged:()=>void}) {
  const request=useAdminReadCache().request
  const [stack,setStack]=useState<(AdminCursor|null)[]>([null]), [epoch,setEpoch]=useState(0)
  const [data,setData]=useState<ModerationReportPage|null>(null), [reportId,setReportId]=useState(''), [loading,setLoading]=useState(true), [error,setError]=useState('')
  const cursor=stack[stack.length-1]
  const reset=()=>{setData(null);setReportId('');setError('');setLoading(true)}
  useEffect(()=>{
    let active=true
    setData(null);setReportId('');setError('');setLoading(true)
    const q=new URLSearchParams({targetKind,targetId})
    if(cursor){q.set('at',cursor.at);q.set('id',cursor.id)}
    void request<unknown>(`/api/admin/moderation-reports?${q}`,'GET').then(value=>{
      if(!active)return
      if(!validModerationReportPage(value,access.viewerId,targetKind,targetId))throw new Error('Moderation report access or target changed.')
      setData(value)
    }).catch(e=>{if(active)setError(e instanceof Error?e.message:'Unable to load moderation reports.')}).finally(()=>{if(active)setLoading(false)})
    return()=>{active=false}
  },[request,access.viewerId,targetId,targetKind,cursor,epoch])
  const chosen=data?.rows.find(r=>r.id===reportId)
  return <section className={styles.caseEvidence} aria-label="Manage moderation">
    <h3>Manage {name}</h3>
    <p className={styles.intro}>Choose an upheld report for this record. The existing report-bound moderation rules apply.</p>
    <ShiningButton variant="outline" size="compact" showArrow={false} onClick={onClose}>Close</ShiningButton>
    {loading&&<p aria-busy="true">Loading upheld reports…</p>}
    {error&&<><p className={styles.error} role="alert">{error}</p><ShiningButton variant="outline" onClick={()=>{reset();setEpoch(n=>n+1)}}>Retry</ShiningButton></>}
    {data&&<>
      {data.rows.length===0?<p>No accessible upheld reports for this record. Moderation requires an upheld report.</p>:<AdminFilterSelect label="Associated upheld report" value={reportId} options={[{value:'',label:'Select report'},...data.rows.map(r=>({value:r.id,label:`${r.reason.replace(/_/g,' ')} · ${new Date(r.decidedAt).toLocaleDateString('en-CA',{timeZone:'America/Toronto'})} · ${r.id.slice(0,8)}`}))]} onChange={setReportId}/>}
      {(stack.length>1||data.next)&&<div className={styles.pagination}><ShiningButton variant="outline" showArrow={false} disabled={stack.length===1} onClick={()=>{reset();setStack(s=>s.slice(0,-1))}}>Previous</ShiningButton><span>Page {stack.length}</span><ShiningButton variant="outline" showArrow={false} disabled={!data.next} onClick={()=>{if(data.next){reset();setStack(s=>[...s,data.next])}}}>Next</ShiningButton></div>}
      {chosen&&(targetKind==='product'?<AdminListingModeration key={chosen.id} reportId={chosen.id} viewerId={access.viewerId} targetId={targetId} onChanged={onChanged}/>:<AdminSubjectModeration key={chosen.id} reportId={chosen.id} viewerId={access.viewerId} targetId={targetId} targetKind={targetKind} onChanged={onChanged}/>)}
    </>}
  </section>
}
