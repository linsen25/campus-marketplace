import { useEffect, useState } from 'react'
import { BarChart, Bar, CartesianGrid, XAxis, YAxis, Tooltip, Legend } from 'recharts'
import { ChartContainer } from '@/components/ui/chart'
import { Skeleton } from '@/components/ui/skeleton'
import ShiningButton from '@/components/animata/button/shining-button'
import { useAdminReadCache } from '@/lib/admin-read-cache'
import type { AdminOverview } from '@/lib/admin-console'
import { validAdminMetrics } from '@/lib/admin-overview-metrics'
import type { AdminMetrics, GrowthDay, ModerationDay } from '@/lib/admin-overview-metrics'
import styles from './admin-console.module.css'
import { AdminPresenceMetric } from './admin-presence-metric'

const count=(n: number|undefined)=>typeof n==='number' && Number.isSafeInteger(n) && n>=0?n.toLocaleString('en-CA'):'—'
function Metric({label,value,note}:{label:string;value?:number;note?:string}) {
  return <article className={styles.stat}><span>{label}</span><strong>{count(value)}</strong>{note && <small className={styles.metricNote}>{note}</small>}</article>
}
const growthConfig={users:{label:'Users',color:'#7537d9'},listings:{label:'Listings',color:'#397dc0'},shops:{label:'Shops',color:'#16917c'}}
const moderationConfig={submitted:{label:'Submitted',color:'#7537d9'},upheld:{label:'Upheld',color:'#bd5d40'},dismissed:{label:'Dismissed',color:'#79879b'}}
function Trend({title,data,moderation=false}:{title:string;data:GrowthDay[]|ModerationDay[];moderation?:boolean}) {
  const config: Record<string,{label:string;color:string}>=moderation?moderationConfig:growthConfig
  return <section className={styles.metricPanel}><h2>{title}</h2><p className={styles.metricNote}>Last 30 calendar days · Toronto time · includes today</p>
    <ChartContainer config={config} className={styles.metricChart}>
      <BarChart accessibilityLayer data={data} margin={{top:12,right:10,left:0,bottom:4}}>
        <CartesianGrid vertical={false} stroke="#e9e6ee"/>
        <XAxis dataKey="date" tickFormatter={(v:string)=>v.slice(5)} minTickGap={34} tickLine={false} axisLine={false} tick={{fill:'#676475',fontSize:11}}/>
        <YAxis width={30} allowDecimals={false} tickLine={false} axisLine={false} tick={{fill:'#676475',fontSize:11}} domain={[0,'auto']}/>
        <Tooltip contentStyle={{background:'#fff',border:'1px solid #ddd6e8',color:'#252433',borderRadius:10}} labelStyle={{color:'#252433'}} itemStyle={{color:'#252433'}}/>
        <Legend wrapperStyle={{fontSize:12}}/>
        {Object.entries(config).map(([key,c])=><Bar key={key} name={c.label} dataKey={key} fill={c.color} radius={[4,4,0,0]} maxBarSize={16} isAnimationActive={false}/>)}
      </BarChart>
    </ChartContainer>
  </section>
}

function ReportSummary({data,pending}:{data:ModerationDay[];pending?:number}) {
  const totals=data.reduce((sum,day)=>({
    submitted:sum.submitted+day.submitted,
    upheld:sum.upheld+day.upheld,
    dismissed:sum.dismissed+day.dismissed,
  }),{submitted:0,upheld:0,dismissed:0})
  const chartData=[{period:'Last 30 days',...totals}]
  return <section className={styles.metricPanel}><h2>Moderation totals</h2><p className={styles.metricNote}>Current queue plus 30-day report totals. Submitted and decided counts can differ by day.</p>
    <ChartContainer config={moderationConfig} className={styles.metricChart}>
      <BarChart accessibilityLayer data={chartData} margin={{top:12,right:10,left:0,bottom:4}}>
        <CartesianGrid vertical={false} stroke="#e9e6ee"/>
        <XAxis dataKey="period" tickLine={false} axisLine={false} tick={{fill:'#676475',fontSize:11}}/>
        <YAxis width={30} allowDecimals={false} tickLine={false} axisLine={false} tick={{fill:'#676475',fontSize:11}} domain={[0,'auto']}/>
        <Tooltip contentStyle={{background:'#fff',border:'1px solid #ddd6e8',color:'#252433',borderRadius:10}} labelStyle={{color:'#252433'}} itemStyle={{color:'#252433'}}/>
        <Legend wrapperStyle={{fontSize:12}}/>
        {Object.entries(moderationConfig).map(([key,c])=><Bar key={key} name={c.label} dataKey={key} fill={c.color} radius={[4,4,0,0]} maxBarSize={42} isAnimationActive={false}/>) }
      </BarChart>
    </ChartContainer>
    <div className={styles.reportSummaryStats}><Metric label="Pending now" value={pending}/><Metric label="Submitted (30d)" value={totals.submitted}/><Metric label="Upheld (30d)" value={totals.upheld}/><Metric label="Dismissed (30d)" value={totals.dismissed}/></div>
  </section>
}

function Membership({data}:{data:AdminMetrics['membership']}) {
  const groups=[['Trial',data.trial,'#8b5cf6'],['Active',data.active,'#16917c'],['Grace period',data.grace,'#cb862d'],['Inactive',data.inactive,'#a1a1b1']] as const
  const total=groups.reduce((sum,g)=>sum+g[1],0)
  return <section className={styles.metricPanel}><h2>Shop membership</h2><p className={styles.metricNote}>Current entitlement status of existing shops</p><div className={styles.membershipTotal}><strong>{count(total)}</strong><span>Total shops</span></div><div className={styles.membershipBar} aria-hidden="true">{total>0&&groups.map(([label,n,color])=><span key={label} style={{width:`${100*n/total}%`,background:color}}/>)}</div><div className={styles.membershipLegend}>{groups.map(([label,n,color])=><div key={label}><span style={{background:color}}/><span>{label}</span><strong>{count(n)}</strong></div>)}</div><div className={styles.renewalStats}><Metric label="Auto-renew enabled" value={data.autoRenew} note="Active Stripe subscribers"/><Metric label="Cancel at period end" value={data.cancelAtEnd}/><Metric label="Renewed (30d)" value={data.renewedUsers} note="Users with verified renewal payments"/></div><p className={styles.metricNote}>Renewal payments are historical verified records, not net revenue. Subscription counts reflect the last synced provider state.</p></section>
}
export default function AdminOverviewDashboard({overview}:{overview:AdminOverview}) {
  const cache=useAdminReadCache(),marketplaceRequest=cache.request
  const [metrics,setMetrics]=useState<AdminMetrics|null>(null)
  const [loading,setLoading]=useState(false)
  const [error,setError]=useState('')
  const [retry,setRetry]=useState(0)
  const actor=overview.access.viewerId
  const platform=overview.access.platform
  useEffect(()=>{
    let active=true
    const cached=platform?cache.peek<AdminMetrics>('/api/admin/overview-metrics'):undefined
    setMetrics(cached??null);setError('');setLoading(platform&&!cached)
    if (!platform) return ()=>{active=false}
    void marketplaceRequest<unknown>('/api/admin/overview-metrics','GET').then(result=>{
      if(!active)return
      if(!validAdminMetrics(result,actor))throw new Error('Invalid or changed administrator access.')
      setMetrics(result)
    }).catch(()=>{if(active)setError('Unable to load dashboard metrics. Please retry.')}).finally(()=>{if(active)setLoading(false)})
    return ()=>{active=false}
  },[actor,platform,retry,cache,marketplaceRequest])
  const live=metrics?.access.viewerId===actor && platform ? metrics : null
  const p=overview.platform, r=overview.reports
  return <>
    <p className={styles.intro}>Platform totals and recent activity. Administrator accounts are excluded from marketplace user counts.</p>
    <div className={styles.overviewKpis}>
      {p && <><AdminPresenceMetric key={actor} actor={actor}/><Metric label="Total users" value={p.profiles}/><Metric label="Verified users" value={live?.users.verifiedUsers}/><Metric label="New users (30d)" value={live?.users.newUsers}/><Metric label="Signed in (24h)" value={live?.users.signedIn24h} note="Not live online users"/><Metric label="Shops" value={p.shops}/><Metric label="Total listings" value={p.totalListings}/><Metric label="Available listings" value={p.availableListings}/><Metric label="Auto-renew enabled" value={live?.membership.autoRenew}/></>}
      {r && <Metric label="Pending reports" value={r.pending}/>}
    </div>
    {platform && loading && <div className={styles.overviewCharts} aria-busy="true" aria-label="Loading overview metrics"><Skeleton className={styles.metricLoading}/><Skeleton className={styles.metricLoading}/></div>}
    {platform && error && <section className={styles.metricPanel}><p role="alert">{error}</p><ShiningButton variant="purple" size="compact" showArrow={false} onClick={()=>{cache.clear();setRetry(x=>x+1)}}>Retry metrics</ShiningButton></section>}
    {live && <><div className={styles.overviewCharts}><Trend title="Platform growth" data={live.growth}/><Membership data={live.membership}/>{r && live.moderation && <><Trend title="Report activity" data={live.moderation} moderation/><ReportSummary data={live.moderation} pending={r.pending}/></>}</div><p className={styles.metricNote}>Metrics updated: {new Date(live.asOf).toLocaleString('en-CA',{timeZone:'America/Toronto'})} (Toronto)</p></>}

  </>
}
