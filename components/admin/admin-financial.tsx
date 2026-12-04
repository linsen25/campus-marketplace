import { useEffect, useState } from 'react'
import { BarChart, Bar, CartesianGrid, XAxis, YAxis, Tooltip } from 'recharts'
import { ChartContainer } from '@/components/ui/chart'
import ShiningButton from '@/components/animata/button/shining-button'
import { Skeleton } from '@/components/ui/skeleton'
import AdminFilterSelect from '@/components/admin/admin-filter-select'
import { marketplaceRequest } from '@/lib/listings-api'
import { adminAccessKey } from '@/lib/admin-read-cache'
import type { AdminAccess, AdminCursor } from '@/lib/admin-console'
import { canReadFinancial, financialSearch, financialQueueKeys, validFinancialPage } from '@/lib/admin-financial'
import type { FinancialPage, FinancialRow, FinancialView, FinancialHealth } from '@/lib/admin-financial'
import styles from './admin-console.module.css'

const mainTabs=[{value:'overview',label:'Overview'},{value:'transactions',label:'Transactions'},{value:'refunds',label:'Refunds'},{value:'transfers',label:'Transfers'},{value:'billing',label:'Billing'},{value:'operations',label:'Operations'}] as const
type Tab=typeof mainTabs[number]['value']
const billingTabs=[{value:'subscriptions',label:'Subscriptions'},{value:'invoices',label:'Invoices'},{value:'one_month',label:'One-month payment proofs'}]
const operationsTabs=[{value:'webhooks',label:'Webhook events'},{value:'workers',label:'Worker runs'},{value:'cases',label:'Operational cases'}]
const labels: Record<FinancialView,string>={overview:'Overview',transactions:'Order payment attempts',refunds:'Refund operations',transfers:'Seller transfer operations',subscriptions:'Subscriptions',invoices:'Invoices',one_month:'Verified one-month payment proofs',webhooks:'Webhook events',workers:'Stripe worker runs',cases:'Operational cases'}
const queueLabels=['Stripe Webhook','Payment reconciliation','Refund operations','Transfer operations','Operational cases']
const date=(v:string|null)=>v?new Date(v).toLocaleString('en-CA',{timeZone:'America/Toronto'}):'—'
const money=(n:number|null,currency:string|null)=>n===null?'—':currency==='CAD'?`CAD ${(n/100).toLocaleString('en-CA',{minimumFractionDigits:2,maximumFractionDigits:2})}`:`${n.toLocaleString('en-CA')} minor units (${currency||'currency unknown'})`
const count=(n:number)=>n.toLocaleString('en-CA')
function Metric({label,value,note}:{label:string;value:string;note?:string}) {return <article className={styles.stat}><span>{label}</span><strong>{value}</strong>{note&&<small className={styles.metricNote}>{note}</small>}</article>}
function Health({health}:{health:FinancialHealth}) {
  const w=health.lastWorker
  return <section className={styles.metricPanel}><h2>System health</h2><p className={styles.metricNote}>Due queues only; counts are bounded. Internal protection cases can be included. No payment or worker action is executed here.</p>
    <p><strong>Latest Stripe worker:</strong> {w?`${w.status} · ${w.enabled?'enabled':'disabled'} · ${date(w.startedAt)}`:'No recorded run'}{w?.completedAt&&` · completed ${date(w.completedAt)}`}</p>
    <p><strong>Database scheduling:</strong> {health.schedulerAvailable?(health.missingJobs.length?'Expected jobs missing or inactive':'Expected database jobs present'):'Scheduler metadata unavailable'}</p>
    {health.missingJobs.length>0&&<p className={styles.metricNote}>{health.missingJobs.join(' · ')}</p>}
    <p className={styles.metricNote}>This checks known database jobs only, not an external Stripe worker scheduler. Worker history has no stored mode field.</p>
    <div className={styles.tableWrap}><table><thead><tr><th>Queue</th><th>Due</th><th>Oldest due (Toronto)</th><th>Stale leases</th><th>Needs attention</th></tr></thead><tbody>{financialQueueKeys.map((k,i)=>{const q=health.queues[k];return <tr key={k}><td>{queueLabels[i]}</td><td>{count(q.dueCount)}{q.capped?'+':''}</td><td>{date(q.oldestDueAt)}</td><td>{count(q.staleLeaseCount)}</td><td>{count(q.needsAttentionCount)}</td></tr>})}</tbody></table></div></section>
}
function Overview({data}:{data:FinancialPage}) {
  if (!data.summary||!data.trend||!data.health) return null
  const s=data.summary
  return <><div className={styles.overviewKpis}>
    <Metric label="Order payment attempts" value={count(s.paymentAttempts)}/><Metric label="Paid attempts" value={count(s.paid)}/><Metric label="Processing attempts" value={count(s.processing)}/><Metric label="Failed attempts" value={count(s.failed)}/>
    <Metric label="Recorded paid CAD" value={money(s.paidCadCents,'CAD')} note={`${s.paidWithoutCadAmount} paid attempts without a usable CAD amount`}/><Metric label="Recorded buyer fees" value={money(s.recordedFeeCadCents,'CAD')} note={`${s.paidCadWithoutFee} CAD paid attempts missing fee snapshot`}/>
    <Metric label="Refund operations" value={count(s.refunds)}/><Metric label="Seller transfers" value={count(s.transfers)}/><Metric label="Manual review" value={count(s.manualReview)} note="Includes internal protection cases"/><Metric label="Webhook records" value={count(s.webhooks)}/>
  </div><section className={styles.metricPanel}><h2>Paid order volume</h2><p className={styles.metricNote}>Last 30 calendar days · Toronto · recorded paid CAD cents before refunds, fees charged by Stripe or transfers. Not net revenue or a Stripe balance.</p>
    <ChartContainer config={{amount:{label:'Paid CAD',color:'#7537d9'}}} className={styles.metricChart}><BarChart accessibilityLayer data={data.trend.map(d=>({date:d.date,amount:d.cadCents/100}))} margin={{top:12,right:10,left:0,bottom:4}}><CartesianGrid vertical={false} stroke="#e9e6ee"/><XAxis dataKey="date" tickFormatter={(v:string)=>v.slice(5)} minTickGap={34} tickLine={false} axisLine={false}/><YAxis width={55}/><Tooltip contentStyle={{background:'#fff',border:'1px solid #ddd6e8',borderRadius:10}}/><Bar name="Paid CAD" dataKey="amount" fill="#7537d9" radius={[4,4,0,0]} maxBarSize={24} isAnimationActive={false}/></BarChart></ChartContainer></section><Health health={data.health}/></>
}
function Rows({rows,view}:{rows:FinancialRow[];view:FinancialView}) {
  const monetary=['transactions','refunds','transfers','invoices','one_month'].includes(view)
  const relatedLabel=view==='subscriptions'?'Period end':view==='one_month'?'Service period end':view==='cases'?'Response due':view==='transactions'||view==='workers'?'Finished':view==='webhooks'?'Processed':view==='invoices'?'Paid at':'Updated'
  const cols=5+(monetary?1:0)+(view==='transactions'?1:0)
  return <div className={styles.tableWrap}><table><thead><tr><th>Recorded (Toronto)</th><th>Record / reference</th><th>Status</th>{monetary&&<th>{view==='invoices'?'Recorded paid':'Amount'}</th>}{view==='transactions'&&<th>Buyer fee snapshot</th>}<th>Reconciliation / details</th><th>{relatedLabel} (Toronto)</th></tr></thead><tbody>{rows.length===0?<tr><td colSpan={cols}>No matching records.</td></tr>:rows.map(r=><tr key={r.id}><td>{date(r.at)}</td><td><strong>{r.reference||'No provider reference'}</strong>{r.orderId&&<p className={styles.metricNote}>Order: {r.orderId}</p>}<details><summary>Record ID</summary><code>{r.id}</code></details></td><td><span className={styles.role}>{r.status.replace(/_/g,' ')}</span>{r.providerStatus&&<p className={styles.metricNote}>{r.providerStatus}</p>}<p className={styles.metricNote}>{r.recordScope==='test'?'TEST':r.recordScope==='internal'?'Internal':'Mode not stored'}</p></td>{monetary&&<td>{money(r.amountCents,r.currency)}</td>}{view==='transactions'&&<td>{money(r.feeCents,r.currency)}</td>}<td>{r.detail||'—'}{r.attempts!==null&&<p className={styles.metricNote}>{view==='workers'||view==='transactions'?'Retries / reconcile attempts':'Attempts'}: {r.attempts}</p>}{r.errorCode&&<p className={styles.metricNote}>Error: {r.errorCode}</p>}</td><td>{date(r.relatedAt)}</td></tr>)}</tbody></table></div>
}
export default function AdminFinancial({access}:{access:AdminAccess}) {
  const [tab,setTab]=useState<Tab>('overview'),[billing,setBilling]=useState<FinancialView>('subscriptions'),[operation,setOperation]=useState<FinancialView>('webhooks')
  const view:FinancialView=tab==='billing'?billing:tab==='operations'?operation:tab
  const [stack,setStack]=useState<(AdminCursor|null)[]>([null]),[draft,setDraft]=useState(''),[search,setSearch]=useState(''),[epoch,setEpoch]=useState(0)
  const [data,setData]=useState<FinancialPage|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState('')
  const cursor=stack[stack.length-1],actor=access.viewerId,scope=adminAccessKey(access),allowed=canReadFinancial(access)
  useEffect(()=>{
    let active=true
    setData(null);setError('');setLoading(true)
    if (!allowed) return ()=>{active=false}
    const query=new URLSearchParams({view});if(search)query.set('search',search);if(cursor){query.set('at',cursor.at);query.set('id',cursor.id)}
    void marketplaceRequest<unknown>(`/api/admin/financial?${query}`,'GET').then(result=>{
      if (!active)return
      if (!validFinancialPage(result,actor,view)||adminAccessKey(result.access)!==scope)throw new Error('Financial access or response changed. Refresh the dashboard.')
      setData(result)
    }).catch(e=>{if(active){setData(null);setError(e instanceof Error?e.message:'Unable to load financial data.')}}).finally(()=>{if(active)setLoading(false)})
    return ()=>{active=false}
  },[actor,scope,allowed,view,cursor,search,epoch])
  const reset=()=>{setData(null);setError('');setLoading(true);setStack([null]);setDraft('');setSearch('')}
  const live=data?.view===view&&data.access.viewerId===actor&&adminAccessKey(data.access)===scope?data:null
  if (!allowed)return null
  return <><p className={styles.intro}>Read-only · configured Stripe TEST platform. No money movement. Shop billing and worker history lack a stored mode; those records are separately identified and excluded from order-payment totals.</p>
    <section className={styles.panel}><div className={styles.filters} aria-label="Financial navigation">{mainTabs.map(t=><ShiningButton key={t.value} variant={tab===t.value?'purple':'outline'} size="compact" showArrow={false} onClick={()=>{if(tab!==t.value){reset();setTab(t.value)}}}>{t.label}</ShiningButton>)}</div>
      {tab==='billing'&&<AdminFilterSelect label="Billing record" value={billing} options={billingTabs} onChange={v=>{if(billingTabs.some(t=>t.value===v)){reset();setBilling(v as FinancialView)}}}/>}
      {tab==='operations'&&<AdminFilterSelect label="Operational record" value={operation} options={operationsTabs} onChange={v=>{if(operationsTabs.some(t=>t.value===v)){reset();setOperation(v as FinancialView)}}}/>}
      {view!=='overview'&&<form className={styles.directorySearch} onSubmit={e=>{e.preventDefault();const q=draft.trim();if(q&&!financialSearch(q)){setError('Enter a valid exact record, order or Stripe reference.');return}setData(null);setLoading(true);setStack([null]);setSearch(q);setEpoch(n=>n+1)}}><label>Exact order / record / provider reference<input value={draft} onChange={e=>setDraft(e.target.value)} maxLength={160} placeholder="Order ID or provider reference"/></label><ShiningButton type="submit" variant="purple" size="compact" showArrow={false} disabled={loading} onClick={()=>undefined}>Search</ShiningButton><ShiningButton variant="outline" size="compact" showArrow={false} onClick={()=>{reset();setEpoch(n=>n+1)}}>Clear</ShiningButton></form>}
    </section>
    {loading&&<div aria-busy="true" aria-label="Loading financial data" className={styles.stats}><Skeleton className={styles.skeleton}/><Skeleton className={styles.skeleton}/></div>}
    {error&&<section className={styles.panel}><p className={styles.error} role="alert">{error}</p><ShiningButton variant="outline" size="compact" showArrow={false} onClick={()=>{setData(null);setError('');setLoading(true);setEpoch(n=>n+1)}}>Retry</ShiningButton></section>}
    {live&&<>{view==='overview'?<Overview data={live}/>:<section className={styles.panel}><h2>{labels[view]}</h2><p className={styles.intro}>Newest first · {live.rows.length} records on this page{search?' · exact search':''}.</p><Rows rows={live.rows} view={view}/>{(stack.length>1||live.next)&&<div className={styles.pagination}><ShiningButton variant="outline" showArrow={false} disabled={stack.length===1||loading} onClick={()=>{setData(null);setLoading(true);setStack(s=>s.slice(0,-1))}}>Previous</ShiningButton><span>Page {stack.length}</span><ShiningButton variant="outline" showArrow={false} disabled={!live.next||loading} onClick={()=>{if(live.next){setData(null);setLoading(true);setStack(s=>[...s,live.next])}}}>Next</ShiningButton></div>}</section>}<p className={styles.metricNote}>Database snapshot: {date(live.asOf)} (Toronto). Not a live Stripe balance or payout confirmation.</p></>}
  </>
}
