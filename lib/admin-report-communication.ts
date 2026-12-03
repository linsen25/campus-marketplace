import { reportUuid, validReportText } from '@/lib/shop-report'
export const communicationKinds = ['reply','warning','correction'] as const
export type CommunicationKind = typeof communicationKinds[number]
export type CommunicationRecord = { id:string; kind:CommunicationKind; message:string; createdAt:string }
export type CommunicationPage = { reportId:string; viewerId:string; status:'upheld'|'dismissed'; rows:CommunicationRecord[] }
export const validCommunicationKind = (v:unknown): v is CommunicationKind => typeof v === 'string' && communicationKinds.includes(v as CommunicationKind)
export const validCommunicationMessage = (v:unknown): v is string => validReportText(v) && !!v.trim()
export function validCommunicationPage(value:unknown,reportId:string,viewerId:string): value is CommunicationPage {
  if (!value || typeof value!=='object' || Array.isArray(value)) return false
  const p=value as CommunicationPage
  return p.reportId===reportId && p.viewerId===viewerId && (p.status==='upheld'||p.status==='dismissed') && Array.isArray(p.rows) && p.rows.length<=3 && new Set(p.rows.map(r=>r?.kind)).size===p.rows.length && p.rows.every(r=>r && reportUuid(r.id) && validCommunicationKind(r.kind) && validCommunicationMessage(r.message) && typeof r.createdAt==='string' && Number.isFinite(Date.parse(r.createdAt)) && (p.status==='upheld'||r.kind==='reply'))
}
