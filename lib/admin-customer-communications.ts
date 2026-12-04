import type { AdminAccess, AdminCursor } from '@/lib/admin-console'

export type Channel = 'email' | 'in_app' | 'both'
export type Recipient = { id:string; username:string; emailAllowed:boolean; inAppAllowed:boolean }
export type CustomerTemplate = { id:string; name:string; subject:string; message:string; revision:number }
export type CustomerMessage = { id:string; actorId:string; recipientId:string; recipientName:string; channel:Channel; subject:string; message:string; at:string; inAppState:string; emailState:string; providerEvent:string|null; observedAt:string|null; attempts:number; retryAt:string|null; errorCode:string|null }
export type CustomerEvent = { id:string; recordId:string; actorId:string; action:string; code:string|null; at:string; kind:'message'|'template' }
export type CustomerPage<T> = { rows:T[]; next:AdminCursor|null }
export type CustomerReceipt<T> = { access:AdminAccess; action:string; data:T; transportError?:string }
export const canReadCommunications = (access:AdminAccess) => access.audit && (access.role==='administrator'||access.role==='auditor')
export const canWriteCommunications = (access:AdminAccess) => access.platform && access.role==='administrator'
export const object = (v:unknown):v is Record<string,unknown> => !!v && typeof v==='object' && !Array.isArray(v)
export const uuid = (v:unknown):v is string => typeof v==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
export const channel = (v:unknown):v is Channel => v==='email'||v==='in_app'||v==='both'
export const text = (v:unknown,n:number,single=false):v is string => typeof v==='string' && v.trim().length>0 && Array.from(v.trim()).length<=n && !(single?/[\u0000-\u001f\u007f]/:/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/).test(v)
const date = (v:unknown):v is string => typeof v==='string' && v.length<=45 && Number.isFinite(Date.parse(v))
const code = (v:unknown):v is string => typeof v==='string' && /^[a-z0-9_:]{1,80}$/.test(v)
const nullable = (v:unknown,f:(value:unknown)=>boolean) => v===null||f(v)
const revision = (v:unknown) => typeof v==='number' && Number.isSafeInteger(v) && v>0
export const readActions = ['search','templates','sent','logs','get'] as const
export const writeActions = ['send','save_template','archive_template','dispatch','refresh_delivery'] as const
export function validPayload(action:string,p:unknown) {
  if (!object(p)) return false
  const exact=(keys:string[])=>Object.keys(p).length===keys.length&&keys.every(k=>Object.prototype.hasOwnProperty.call(p,k))
  if (action==='search') return exact(['search'])&&text(p.search,100,true)
  if (action==='templates') return exact([])
  if (action==='sent'||action==='logs') return exact(['at','id'])&&((p.at===null&&p.id===null)||(date(p.at)&&uuid(p.id)))
  if (['get','dispatch','refresh_delivery'].includes(action)) return exact(['id'])&&uuid(p.id)
  if (action==='send') return exact(['id','recipientId','channel','subject','message'])&&uuid(p.id)&&uuid(p.recipientId)&&channel(p.channel)&&text(p.subject,120,true)&&text(p.message,1000)
  if (action==='save_template') return exact(['id','revision','name','subject','message'])&&((p.id===null&&p.revision===null)||(uuid(p.id)&&revision(p.revision)))&&text(p.name,80,true)&&text(p.subject,120,true)&&text(p.message,1000)
  if (action==='archive_template') return exact(['id','revision'])&&uuid(p.id)&&revision(p.revision)
  return false
}
export const validMessage=(v:unknown):v is CustomerMessage=>object(v)&&uuid(v.id)&&uuid(v.actorId)&&uuid(v.recipientId)&&typeof v.recipientName==='string'&&channel(v.channel)&&text(v.subject,120,true)&&text(v.message,1000)&&date(v.at)&&['not_requested','recorded','opt_out'].includes(String(v.inAppState))&&['not_requested','queued','sending','accepted','retryable','failed','blocked','unknown'].includes(String(v.emailState))&&nullable(v.providerEvent,code)&&nullable(v.observedAt,date)&&nullable(v.retryAt,date)&&nullable(v.errorCode,code)&&typeof v.attempts==='number'&&Number.isInteger(v.attempts)&&v.attempts>=0&&v.attempts<=5
const validTemplate=(v:unknown):v is CustomerTemplate=>object(v)&&uuid(v.id)&&text(v.name,80,true)&&text(v.subject,120,true)&&text(v.message,1000)&&revision(v.revision)
const validRecipient=(v:unknown):v is Recipient=>object(v)&&uuid(v.id)&&typeof v.username==='string'&&typeof v.inAppAllowed==='boolean'&&typeof v.emailAllowed==='boolean'
const validEvent=(v:unknown):v is CustomerEvent=>object(v)&&uuid(v.id)&&uuid(v.recordId)&&uuid(v.actorId)&&code(v.action)&&nullable(v.code,code)&&date(v.at)&&(v.kind==='message'||v.kind==='template')
function validPage(v:unknown,validate:(row:unknown)=>boolean) {
  if (!object(v)||!Array.isArray(v.rows)||v.rows.length>25||!v.rows.every(validate)) return false
  if (v.next===null) return true
  const last=v.rows[v.rows.length-1]
  return v.rows.length===25&&object(v.next)&&date(v.next.at)&&uuid(v.next.id)&&v.next.id===last.id&&v.next.at===last.at
}
export function validReceipt(v:unknown,actor:string,action:string) {
  if (!object(v)||!object(v.access)||v.access.viewerId!==actor||v.action!==action||v.access.audit!==true||typeof v.access.reports!=='boolean'||!((v.access.role==='administrator'&&v.access.platform===true)||(v.access.role==='auditor'&&v.access.platform===false))) return false
  if (['search','templates','send','save_template','archive_template'].includes(action)&&v.access.role!=='administrator') return false
  if (action==='search') return Array.isArray(v.data)&&v.data.length<=20&&v.data.every(validRecipient)
  if (action==='templates') return Array.isArray(v.data)&&v.data.length<=100&&v.data.every(validTemplate)
  if (action==='sent'||action==='logs') return validPage(v.data,action==='sent'?validMessage:validEvent)
  if (action==='save_template'||action==='archive_template') return validTemplate(v.data)
  if (action==='get'||action==='send') return validMessage(v.data)
  return false
}
