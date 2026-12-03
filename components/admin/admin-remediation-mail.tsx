import { useEffect, useRef, useState } from 'react'
import ShiningButton from '@/components/animata/button/shining-button'
import { useAdminReadCache } from '@/lib/admin-read-cache'
import styles from './admin-console.module.css'
type MailStatus = { reportId:string; viewerId:string; state:'none'|'sending'|'accepted'|'retryable'|'failed'|'expired'; attempts:number; blocked:string|null; retryAt:string|null; errorCode:string|null; instruction:string|null; transportCode?:string|null }
export default function AdminRemediationMail({reportId,viewerId}: {reportId:string;viewerId:string}) {
  const marketplaceRequest=useAdminReadCache().request
  const [status,setStatus]=useState<MailStatus|null>(null), [instruction,setInstruction]=useState(''), [confirm,setConfirm]=useState(false), [error,setError]=useState(''), [busy,setBusy]=useState(true), [epoch,setEpoch]=useState(0)
  const [preview,setPreview]=useState(false)
  const serial=useRef(0), pending=useRef(false)
  const endpoint=`/api/admin/remediation-mail?reportId=${encodeURIComponent(reportId)}`
  const accept=(data:MailStatus)=>{if(data.reportId!==reportId||data.viewerId!==viewerId)throw new Error('Mail access changed.');setStatus(data)}
  useEffect(()=>{
    const token=++serial.current;setStatus(null);setError('');setBusy(true);setPreview(false);setConfirm(false)
    void marketplaceRequest<MailStatus>(endpoint,'GET').then(data=>{if(token===serial.current)accept(data)}).catch(e=>{if(token===serial.current)setError(e instanceof Error?e.message:'Unable to read mail status.')}).finally(()=>{if(token===serial.current)setBusy(false)})
    return()=>{++serial.current}
  // endpoint and viewer identity are the complete status scope.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[endpoint,viewerId,epoch])
  const send=async()=>{
    if(pending.current||busy||!status||status.blocked||!confirm||(status.state!=='none'&&status.state!=='retryable')||(status.state==='none'&&(!preview||!instruction.trim())))return
    pending.current=true;setBusy(true);setError('');setConfirm(false);const token=++serial.current
    try{const data=await marketplaceRequest<MailStatus>(endpoint,'POST',{viewerId,instruction:status.state==='none'?instruction.trim():null});if(token===serial.current){accept(data);if(data.state!=='none')setInstruction('')}}catch(e){if(token===serial.current){setStatus(null);setError(e instanceof Error?e.message:'Mail outcome not confirmed. Refresh status.')}}finally{pending.current=false;if(token===serial.current)setBusy(false)}
  }
  const blocked=status?.blocked||status?.transportCode
  const eligible=status&&(status.state==='none'||status.state==='retryable')&&!status.blocked
  const label=status?.state==='accepted'?'Accepted by Resend (delivery not confirmed)':status?.state==='sending'?'Send in progress — refresh status':status?.state==='retryable'?'Retry available after the indicated time':status?.state==='failed'?'Send failed or outcome unconfirmed — no automatic resend':status?.state==='expired'?'Retry window exhausted — delivery outcome may be unknown':'Not sent'
  return <div className={styles.decision}><h3>Correction email</h3><p className={styles.intro}>Send a separate correction request to the reported content owner. Do not include the reporter’s identity or private case evidence in your instructions. Reporter details and internal decision notes are not copied automatically. No account or transaction changes.</p>
    {error&&<p className={styles.error} role="alert">{error}</p>}
    {busy&&<p aria-busy="true">Checking mail status…</p>}
    {status&&<p role="status">{label} · Attempts: {status.attempts}{status.retryAt&&` · Retry after ${new Date(status.retryAt).toLocaleString('en-CA',{timeZone:'America/Toronto'})}`}{status.errorCode&&` · ${status.errorCode}`}</p>}
    {status?.instruction&&<><h4>Recorded correction instructions</h4><p className={styles.details}>{status.instruction}</p></>}
    {blocked&&<p role="alert">{blocked==='email_opt_out'?'Recipient has disabled email notifications.':blocked==='test_sender_recipient_restricted'?'Test sender cannot email this recipient. Configure a verified sender before retrying.':'Verified recipient email unavailable.'}</p>}
    {eligible&&<>{status.state==='none'&&<label>Correction instructions (sent to the recipient)<textarea value={instruction} maxLength={1000} disabled={busy} onChange={e=>{setInstruction(e.target.value);setConfirm(false);setPreview(false)}}/></label>}{status.state==='none'&&<><ShiningButton variant="outline" showArrow={false} disabled={busy||!instruction.trim()} onClick={()=>{setPreview(true);setConfirm(false)}}>Preview correction email</ShiningButton>{preview&&<section className={styles.reportMailPreview}><h4>Correction required</h4><p className={styles.details}>{instruction.trim()}</p><p className={styles.metricNote}>Preview of your correction instructions. No email has been sent by this preview.</p></section>}</>}{(status.state==='retryable'||preview)&&<><label><input type="checkbox" checked={confirm} disabled={busy} onChange={e=>setConfirm(e.target.checked)}/> {status.state==='none'?'I reviewed the instructions and confirm sending this email.':'Retry the original, unchanged email.'}</label><ShiningButton variant="purple" showArrow={false} disabled={busy||!confirm||(status.state==='none'&&(!preview||!instruction.trim()))||(status.state==='retryable'&&!!status.retryAt&&Date.parse(status.retryAt)>Date.now())} loading={busy} onClick={()=>void send()}>{status.state==='none'?'Send correction email':'Retry original email'}</ShiningButton></>}</>}
    <ShiningButton variant="outline" size="compact" showArrow={false} disabled={busy} onClick={()=>{setConfirm(false);setEpoch(e=>e+1)}}>Refresh mail status</ShiningButton>
  </div>
}
