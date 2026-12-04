import { useEffect,useRef,useState } from 'react'
import ShiningButton from '@/components/animata/button/shining-button'
import AdminFilterSelect from './admin-filter-select'
import { useAdminReadCache } from '@/lib/admin-read-cache'
import type { AdminAccess,AdminCursor } from '@/lib/admin-console'
import { canWriteCommunications,validReceipt,validPayload,channel as isChannel,validMessage } from '@/lib/admin-customer-communications'
import type { Channel,Recipient,CustomerMessage,CustomerTemplate,CustomerReceipt,CustomerPage,CustomerEvent } from '@/lib/admin-customer-communications'
import styles from './admin-console.module.css'
import layout from './admin-communications-layout.module.css'
const endpoint='/api/admin/communications'
const date=(value:string)=>new Date(value).toLocaleString('en-CA',{timeZone:'America/Toronto'})
const errorText=(e:unknown)=>e instanceof Error?e.message:'Communication request failed. Refresh before retrying.'
const emailLabel=(m:CustomerMessage)=>m.emailState==='accepted'?(m.providerEvent?`Resend: ${m.providerEvent}`:'Accepted by Resend; delivery not confirmed'):m.emailState==='unknown'?'Outcome unknown — do not resend':m.emailState.replace(/_/g,' ')
export default function AdminCommunications({access,initialRecipientId}:{access:AdminAccess;initialRecipientId?:string}) {
  const request=useAdminReadCache().request,actor=access.viewerId,write=canWriteCommunications(access)
  const [tab,setTab]=useState<'compose'|'templates'|'sent'|'logs'>(write?'compose':'sent')
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
  const [search,setSearch]=useState(initialRecipientId||''),[recipients,setRecipients]=useState<Recipient[]>([]),[recipient,setRecipient]=useState<Recipient|null>(null),[searched,setSearched]=useState(false)
  const [channel,setChannel]=useState<Channel>('email'),[subject,setSubject]=useState(''),[message,setMessage]=useState(''),[preview,setPreview]=useState(false),[confirm,setConfirm]=useState(false)
  const [command,setCommand]=useState<string|null>(null),[receipt,setReceipt]=useState<CustomerMessage|null>(null)
  const [templates,setTemplates]=useState<CustomerTemplate[]>([]),[templateId,setTemplateId]=useState(''),[editing,setEditing]=useState<CustomerTemplate|null>(null),[templateName,setTemplateName]=useState(''),[templateSubject,setTemplateSubject]=useState(''),[templateMessage,setTemplateMessage]=useState(''),[archiveConfirm,setArchiveConfirm]=useState(false)
  const [page,setPage]=useState<CustomerPage<CustomerMessage|CustomerEvent>|null>(null),[stack,setStack]=useState<(AdminCursor|null)[]>([null])
  const pending=useRef(false),mounted=useRef(true)
  const invalidate=()=>{setPreview(false);setConfirm(false);setReceipt(null)}
  const cursor=stack[stack.length-1]
  async function get<T>(action:string,p:Record<string,string>={}) {
    const q=new URLSearchParams({action,...p}),data=await request<CustomerReceipt<T>>(`${endpoint}?${q}`,'GET',undefined,true)
    if(!validReceipt(data,actor,action)||data.access.role!==access.role||data.access.platform!==access.platform)throw new Error('Administrator access changed. Refresh the console.')
    return data.data
  }
  async function post<T>(action:string,payload:unknown,expected=action){
    const r=await request<CustomerReceipt<T>>(endpoint,'POST',{viewerId:actor,action,payload})
    if(!validReceipt(r,actor,expected)||r.access.role!==access.role||r.access.platform!==access.platform)throw new Error('Communication receipt not confirmed. Check Sent.')
    return r
  }
  async function run(work:()=>Promise<void>){if(pending.current)return;pending.current=true;setBusy(true);setError('');setNotice('');try{await work()}catch(e){if(mounted.current)setError(errorText(e))}finally{pending.current=false;if(mounted.current)setBusy(false)}}
  async function lookup(value:string){if(!value.trim())return;setSearched(false);setRecipients([]);setRecipient(null);invalidate();const found=await get<Recipient[]>('search',{search:value.trim()});if(!mounted.current)return;setRecipients(found);setSearched(true);if(found.length===1&&found[0].id===value.trim())setRecipient(found[0])}
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[])
  useEffect(()=>{if(!write||!initialRecipientId)return;void run(()=>lookup(initialRecipientId));/* initial recipient is fixed by keyed parent */
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[initialRecipientId,write])
  useEffect(()=>{if(!write)return;let active=true;void get<CustomerTemplate[]>('templates').then(rows=>{if(active)setTemplates(rows)}).catch(e=>{if(active)setError(errorText(e))});return()=>{active=false}
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[write,actor])
  useEffect(()=>{if(tab!=='sent'&&tab!=='logs')return;let active=true;setPage(null);setError('');void get<CustomerPage<CustomerMessage|CustomerEvent>>(tab,cursor?{at:cursor.at,id:cursor.id}:{}).then(rows=>{if(active)setPage(rows)}).catch(e=>{if(active)setError(errorText(e))});return()=>{active=false}
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[tab,cursor,actor])
  const selectTab=(next:typeof tab)=>{if(busy)return;setError('');setNotice('');setPage(null);setStack([null]);setTab(next)}
  const eligible=!!recipient&&(channel==='email'?recipient.emailAllowed:channel==='in_app'?recipient.inAppAllowed:recipient.emailAllowed||recipient.inAppAllowed)
  const draft={id:command||'00000000-0000-0000-0000-000000000000',recipientId:recipient?.id,channel,subject:subject.trim(),message:message.trim()}
  const ready=eligible&&validPayload('send',draft)
  const locked=!!command
  const send=()=>void run(async()=>{if(!ready||!preview||!confirm||!recipient)return;const id=command||crypto.randomUUID();setCommand(id);const result=await post<CustomerMessage>('send',{...draft,id},'get').catch(async e=>{
    // A non-email or opt-out send may return the original send receipt; never issue a second send.
    const saved=await get<CustomerMessage>('get',{id}).catch(()=>null);if(!saved)throw e;return {data:saved,transportError:'Check the saved record before any retry.'}
  });if(result.data.id!==id||result.data.recipientId!==recipient.id||result.data.actorId!==actor||result.data.subject!==subject.trim()||result.data.message!==message.trim()||result.data.channel!==channel)throw new Error('Receipt mismatch. Check Sent.');setReceipt(result.data);setConfirm(false);setNotice(result.transportError||'Communication recorded. Check each channel status.');})
  const newDraft=()=>{setCommand(null);setReceipt(null);setSubject('');setMessage('');setTemplateId('');setPreview(false);setConfirm(false);setError('');setNotice('')}
  const refreshPage=async()=>{setPage(await get<CustomerPage<CustomerMessage|CustomerEvent>>(tab,cursor?{at:cursor.at,id:cursor.id}:{}))}
  const transport=(action:'dispatch'|'refresh_delivery',m:CustomerMessage)=>void run(async()=>{const r=await post<CustomerMessage>(action,{id:m.id},'get');if(r.data.id!==m.id)throw new Error('Message receipt mismatch.');setNotice(r.transportError||'Recorded status refreshed.');if(receipt?.id===m.id)setReceipt(r.data);if(tab==='sent')await refreshPage()})
  const edit=(t:CustomerTemplate|null)=>{setEditing(t);setTemplateName(t?.name||'');setTemplateSubject(t?.subject||'');setTemplateMessage(t?.message||'');setArchiveConfirm(false)}
  const saveTemplate=()=>void run(async()=>{const payload={id:editing?.id??null,revision:editing?.revision??null,name:templateName.trim(),subject:templateSubject.trim(),message:templateMessage.trim()};if(!validPayload('save_template',payload))throw new Error('Enter a valid template.');await post<CustomerTemplate>('save_template',payload);setTemplates(await get<CustomerTemplate[]>('templates'));edit(null);setNotice('Template saved.')})
  const archive=()=>void run(async()=>{if(!editing||!archiveConfirm)return;await post<CustomerTemplate>('archive_template',{id:editing.id,revision:editing.revision});setTemplates(await get<CustomerTemplate[]>('templates'));edit(null);setNotice('Template archived. Previous messages are unchanged.')})
  const messageActions=(m:CustomerMessage)=><div className={styles.reportDecisionActions}>{write&&['queued','retryable','sending'].includes(m.emailState)&&<ShiningButton variant="outline" size="compact" showArrow={false} disabled={busy||!!m.retryAt&&Date.parse(m.retryAt)>Date.now()} onClick={()=>transport('dispatch',m)}>{m.emailState==='queued'?'Send recorded email':'Retry unchanged email'}</ShiningButton>}{write&&m.emailState==='accepted'&&<ShiningButton variant="outline" size="compact" showArrow={false} disabled={busy} onClick={()=>transport('refresh_delivery',m)}>Refresh delivery</ShiningButton>}</div>
  return <section className={styles.panel}><h2>Communications</h2><p className={styles.intro}>Single-customer support messages only. No marketing, account enforcement or payment changes. Email and in-app outcomes are independent.</p>
    <div className={styles.reportDecisionActions}>{(write?(['compose','templates','sent','logs'] as const):(['sent','logs'] as const)).map(t=><ShiningButton key={t} variant={tab===t?'purple':'outline'} size="compact" showArrow={false} disabled={busy} onClick={()=>selectTab(t)}>{({compose:'Compose',templates:'Templates',sent:'Sent',logs:'Delivery Logs'})[t]}</ShiningButton>)}</div>
    {error&&<p className={styles.error} role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}{busy&&<p aria-busy="true">Working…</p>}
    {tab==='compose'&&write&&<div className={`${styles.decision} ${layout.form}`}>
      <form className={styles.directorySearch} onSubmit={e=>{e.preventDefault();void run(()=>lookup(search))}}><label>Recipient username or ID<input value={search} maxLength={100} disabled={busy||locked} onChange={e=>{setSearch(e.target.value);setRecipient(null);setRecipients([]);setSearched(false);invalidate()}}/></label><ShiningButton type="submit" variant="outline" showArrow={false} disabled={busy||locked||!search.trim()} onClick={()=>undefined}>Search</ShiningButton></form>
      {searched&&recipients.length===0&&<p>No matching verified customer.</p>}{recipients.map(r=><label key={r.id}><span><input type="radio" checked={recipient?.id===r.id} disabled={busy||locked} onChange={()=>{setRecipient(r);invalidate()}}/> {r.username} · {r.id}</span><span>Email {r.emailAllowed?'allowed':'unavailable'} · In-app {r.inAppAllowed?'allowed':'opted out'}</span></label>)}
      <AdminFilterSelect label="Channel" value={channel} disabled={busy||locked} onChange={v=>{if(isChannel(v)){setChannel(v);invalidate()}}} options={[{value:'email',label:'Email'},{value:'in_app',label:'In-app'},{value:'both',label:'Both'}]}/>
      <AdminFilterSelect label="Template" value={templateId||'custom'} disabled={busy||locked} onChange={v=>{setTemplateId(v);const t=templates.find(x=>x.id===v);if(t){setSubject(t.subject);setMessage(t.message)}invalidate()}} options={[{value:'custom',label:'Custom message'},...templates.map(t=>({value:t.id,label:t.name}))]}/>
      <label>Subject<input type="text" maxLength={120} value={subject} disabled={busy||locked} onChange={e=>{setSubject(e.target.value);invalidate()}}/></label><label>Message<textarea maxLength={1000} value={message} disabled={busy||locked} onChange={e=>{setMessage(e.target.value);invalidate()}}/></label>
      {!locked&&<div className={layout.actions}><ShiningButton variant="outline" showArrow={false} disabled={!ready||busy} onClick={()=>{setPreview(true);setConfirm(false)}}>Preview</ShiningButton></div>}
      {preview&&<><section className={`${styles.reportMailPreview} ${layout.preview}`}><h3>{subject.trim()}</h3><p>To: {recipient?.username} · {channel}</p><p>{message.trim()}</p><p>UU Customer Support</p></section>{!receipt&&<><label><span><input type="checkbox" checked={confirm} disabled={busy} onChange={e=>setConfirm(e.target.checked)}/> I reviewed this customer support message and confirm sending.</span></label><div className={layout.actions}><ShiningButton variant="purple" showArrow={false} loading={busy} disabled={!ready||!confirm||busy} onClick={send}>{locked?'Check / retry same command':'Send message'}</ShiningButton></div></>}</>}
      {locked&&!receipt&&<p className={styles.intro}>This command is frozen until its outcome is confirmed. Retry only the same command or check Sent. Do not create a duplicate.</p>}
      {receipt&&<section className={`${styles.reportMailPreview} ${layout.preview}`}><p>In-app: {receipt.inAppState.replace(/_/g,' ')}</p><p>Email: {emailLabel(receipt)}</p>{receipt.errorCode&&<p>{receipt.errorCode}</p>}<p>Record: {receipt.id}</p>{messageActions(receipt)}<ShiningButton variant="outline" showArrow={false} disabled={busy} onClick={newDraft}>New communication</ShiningButton></section>}
    </div>}
    {tab==='templates'&&write&&<div className={`${styles.decision} ${layout.form}`}><h3>Saved templates</h3><ShiningButton variant="outline" showArrow={false} disabled={busy} onClick={()=>void run(async()=>{setTemplates(await get<CustomerTemplate[]>('templates'));edit(null)})}>Refresh templates</ShiningButton>{templates.map(t=><div key={t.id} className={styles.reportMailPreview}><strong>{t.name}</strong><p>{t.subject}</p><ShiningButton variant="outline" size="compact" showArrow={false} disabled={busy} onClick={()=>edit(t)}>Edit</ShiningButton></div>)}<h3>{editing?'Edit template':'New template'}</h3><label>Name<input type="text" maxLength={80} value={templateName} onChange={e=>setTemplateName(e.target.value)} disabled={busy}/></label><label>Subject<input type="text" maxLength={120} value={templateSubject} onChange={e=>setTemplateSubject(e.target.value)} disabled={busy}/></label><label>Message<textarea maxLength={1000} value={templateMessage} onChange={e=>setTemplateMessage(e.target.value)} disabled={busy}/></label><ShiningButton variant="purple" showArrow={false} disabled={busy||!validPayload('save_template',{id:editing?.id??null,revision:editing?.revision??null,name:templateName,subject:templateSubject,message:templateMessage})} onClick={saveTemplate}>Save template</ShiningButton>{editing&&<><ShiningButton variant="outline" showArrow={false} disabled={busy} onClick={()=>edit(null)}>New template</ShiningButton><label><span><input type="checkbox" checked={archiveConfirm} onChange={e=>setArchiveConfirm(e.target.checked)} disabled={busy}/> Confirm archive</span></label><ShiningButton variant="red" showArrow={false} disabled={!archiveConfirm||busy} onClick={archive}>Archive template</ShiningButton></>}</div>}
    {(tab==='sent'||tab==='logs')&&<><ShiningButton variant="outline" size="compact" showArrow={false} disabled={busy} onClick={()=>void run(refreshPage)}>Refresh</ShiningButton>{!page&&!error&&<p aria-busy="true">Loading records…</p>}{page&&<><div className={styles.tableWrap}><table><thead><tr><th>Time (Toronto)</th><th>{tab==='sent'?'Customer / subject':'Record'}</th><th>Operator</th><th>Status</th></tr></thead><tbody>{page.rows.length===0?<tr><td colSpan={4}>No records.</td></tr>:page.rows.map(row=>validMessage(row)?<tr key={row.id}><td>{date(row.at)}</td><td><strong>{row.recipientName}</strong><p>{row.subject}</p><details><summary>Message and record ID</summary><p className={styles.reportStatement}>{row.message}</p><code>{row.id}</code><p>{row.recipientId}</p></details></td><td>{row.actorId}</td><td><p>In-app: {row.inAppState.replace(/_/g,' ')}</p><p>Email: {emailLabel(row)}</p><p>Attempts: {row.attempts}</p>{row.observedAt&&<p>Observed: {date(row.observedAt)}</p>}{row.errorCode&&<p>{row.errorCode}</p>}{messageActions(row)}</td></tr>:<tr key={row.id}><td>{date(row.at)}</td><td>{row.kind}: {row.recordId}</td><td>{row.actorId}</td><td>{row.action} {row.code}</td></tr>)}</tbody></table></div><div className={styles.pagination}><ShiningButton variant="outline" showArrow={false} disabled={busy||stack.length===1} onClick={()=>setStack(s=>s.slice(0,-1))}>Previous</ShiningButton><span>Page {stack.length}</span><ShiningButton variant="outline" showArrow={false} disabled={busy||!page.next} onClick={()=>{if(page.next)setStack(s=>[...s,page.next])}}>Next</ShiningButton></div></>}</>}
  </section>
}
