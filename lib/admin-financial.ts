import type { AdminAccess, AdminCursor } from '@/lib/admin-console'

export const financialViews = ['overview','transactions','refunds','transfers','subscriptions','invoices','one_month','webhooks','workers','cases'] as const
export type FinancialView = typeof financialViews[number]
export const financialSummaryKeys = ['paymentAttempts','paid','processing','failed','paidCadCents','recordedFeeCadCents','paidWithoutCadAmount','paidCadWithoutFee','refunds','transfers','manualReview','webhooks'] as const
export const financialQueueKeys = ['stripeWebhook','paymentReconciliation','refundOperations','transferOperations','operationalCases'] as const
export type FinancialRow = {
  id: string; at: string; reference: string|null; orderId: string|null; status: string; providerStatus: string|null;
  amountCents: number|null; currency: string|null; feeCents: number|null; detail: string|null; errorCode: string|null;
  attempts: number|null; relatedAt: string|null; recordScope: 'test'|'mode_unrecorded'|'internal';
}
export type FinancialQueue = { dueCount: number; capped: boolean; oldestDueAt: string|null; staleLeaseCount: number; needsAttentionCount: number }
export type FinancialTrend = { date: string; paid: number; cadCents: number }
export type FinancialHealth = {
  queues: Record<typeof financialQueueKeys[number], FinancialQueue>; schedulerAvailable: boolean; missingJobs: string[];
  lastWorker: { status: string; enabled: boolean; startedAt: string; completedAt: string|null }|null;
}
export type FinancialPage = {
  access: AdminAccess; asOf: string; mode: 'test'; view: FinancialView;
  summary: Record<typeof financialSummaryKeys[number],number>|null; trend: FinancialTrend[]|null; health: FinancialHealth|null;
  rows: FinancialRow[]; next: AdminCursor|null;
}
export function canReadFinancial(access: AdminAccess) {
  return access.audit && (access.role==='administrator' || access.role==='auditor')
}
export function isFinancialView(value: unknown): value is FinancialView {
  return typeof value==='string' && financialViews.some(v=>v===value)
}
const object = (v: unknown): v is Record<string,unknown> => !!v && typeof v==='object' && !Array.isArray(v)
const exact = (v: Record<string,unknown>, keys: readonly string[]) => Object.keys(v).length===keys.length && keys.every(k=>Object.prototype.hasOwnProperty.call(v,k))
const n = (v: unknown): v is number => typeof v==='number' && Number.isSafeInteger(v) && v>=0
const string = (v: unknown, re: RegExp): v is string => typeof v==='string' && !/[\r\n]/.test(v) && re.test(v)
const date = (v: unknown): v is string => typeof v==='string' && v.length<=45 && /^\d{4}-\d{2}-\d{2}T/.test(v) && Number.isFinite(Date.parse(v))
const uuid = (v: unknown) => string(v,/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/)
const code = (v: unknown) => string(v,/^[a-zA-Z0-9_.:-]{1,160}$/)
const nullable = (v: unknown, check: (x: unknown)=>boolean) => v===null || check(v)
export const financialSearch = (v: unknown): v is string => string(v,/^[A-Za-z0-9_.:-]{1,160}$/)
export const financialId = (v: unknown): v is string => string(v,/^(?:[a-f0-9]{64}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/)
export const financialCursor = (at: unknown,id: unknown) => date(at) && financialId(id)
function validAccess(v: unknown,actor: string) {
  return object(v) && exact(v,['viewerId','role','reports','audit','platform']) && v.viewerId===actor && uuid(v.viewerId) && v.audit===true && typeof v.reports==='boolean' && ((v.role==='administrator' && v.platform===true)||(v.role==='auditor' && v.platform===false))
}
function validRow(v: unknown, view: FinancialView) {
  if (!object(v) || !exact(v,['id','at','reference','orderId','status','providerStatus','amountCents','currency','feeCents','detail','errorCode','attempts','relatedAt','recordScope'])) return false
  const scope = ['subscriptions','invoices','one_month','workers'].includes(view) ? v.recordScope==='mode_unrecorded' : view==='cases' ? ['internal','test'].includes(String(v.recordScope)) : v.recordScope==='test'
  return scope && financialId(v.id) && (view==='webhooks' ? String(v.id).length===64 : uuid(v.id)) && date(v.at) && code(v.status) && nullable(v.reference,x=>string(x,/^(pi|re|tr|evt|sub|in|ch|dp|po)_[A-Za-z0-9]{1,240}$/)) && nullable(v.orderId,uuid) && nullable(v.providerStatus,code) && nullable(v.amountCents,n) && nullable(v.currency,x=>string(x,/^[A-Z]{3}$/)) && nullable(v.feeCents,n) && nullable(v.detail,code) && nullable(v.errorCode,x=>string(x,/^[A-Za-z0-9_.:-]{1,80}$/)) && nullable(v.attempts,n) && nullable(v.relatedAt,date)
}
function validTrend(v: unknown) {
  if (!Array.isArray(v)||v.length!==30) return false
  let previous=0
  return v.every((d,i)=>{
    if (!object(d)||!exact(d,['date','paid','cadCents'])||!string(d.date,/^\d{4}-\d{2}-\d{2}$/)||!n(d.paid)||!n(d.cadCents)) return false
    const ms=Date.parse(d.date+'T00:00:00Z')
    if (!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,10)!==d.date||(i>0&&ms-previous!==86400000)) return false
    previous=ms;return true
  })
}
function validHealth(v: unknown) {
  if (!object(v)||!exact(v,['queues','schedulerAvailable','missingJobs','lastWorker'])||!object(v.queues)||!exact(v.queues,financialQueueKeys)||typeof v.schedulerAvailable!=='boolean'||!Array.isArray(v.missingJobs)||v.missingJobs.length>3||!v.missingJobs.every(j=>['marketplace-v2-transaction-due-work','marketplace-notification-email','marketplace-notification-inbox-retention'].includes(j))) return false
  const queues=v.queues
  if (!financialQueueKeys.every(k=>{const q=queues[k];return object(q)&&exact(q,['dueCount','capped','oldestDueAt','staleLeaseCount','needsAttentionCount'])&&n(q.dueCount)&&q.dueCount<=10000&&typeof q.capped==='boolean'&&nullable(q.oldestDueAt,date)&&n(q.staleLeaseCount)&&n(q.needsAttentionCount)})) return false
  const w=v.lastWorker
  return w===null||(object(w)&&exact(w,['status','enabled','startedAt','completedAt'])&&code(w.status)&&typeof w.enabled==='boolean'&&date(w.startedAt)&&nullable(w.completedAt,date))
}
export function validFinancialPage(v: unknown,actor: string,view: FinancialView): v is FinancialPage {
  if (!object(v)||!exact(v,['access','asOf','mode','view','summary','trend','health','rows','next'])||!validAccess(v.access,actor)||!date(v.asOf)||v.mode!=='test'||v.view!==view||!Array.isArray(v.rows)||v.rows.length>25||!v.rows.every(r=>validRow(r,view))) return false
  const rows=v.rows as FinancialRow[]
  if (new Set(rows.map(r=>r.id)).size!==rows.length) return false
  if (v.next!==null) {const last=rows[rows.length-1];if (!object(v.next)||!exact(v.next,['at','id'])||rows.length!==25||v.next.at!==last.at||v.next.id!==last.id) return false}
  if (view!=='overview') return v.summary===null&&v.trend===null&&v.health===null
  const summary=v.summary
  return rows.length===0&&v.next===null&&object(summary)&&exact(summary,financialSummaryKeys)&&financialSummaryKeys.every(k=>n(summary[k]))&&validTrend(v.trend)&&validHealth(v.health)
}
