import { reportUuid } from '@/lib/shop-report'
import type { AdminPage } from '@/lib/admin-console'

export type ModerationTargetKind = 'product' | 'shop' | 'seller'
export type ModerationReport = { id: string; targetId: string; targetKind: ModerationTargetKind; status: 'upheld'; reason: string; decidedAt: string }
export type ModerationReportPage = AdminPage<ModerationReport> & { targetKind: ModerationTargetKind; targetId: string }
export function moderationTargetKind(value: unknown): value is ModerationTargetKind {
  return value === 'product' || value === 'shop' || value === 'seller'
}
export function validModerationDate(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 45 && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value))
}
export function validModerationReportPage(value: unknown, viewerId: string, targetKind: ModerationTargetKind, targetId: string): value is ModerationReportPage {
  if (!value || typeof value !== 'object') return false
  const d = value as ModerationReportPage
  return d.access?.viewerId === viewerId && d.access.role === 'administrator' && d.access.platform === true && d.access.reports === true && typeof d.access.audit === 'boolean' && d.targetKind === targetKind && d.targetId === targetId && Array.isArray(d.rows) && d.rows.length <= 25 && new Set(d.rows.map(r => r?.id)).size === d.rows.length && d.rows.every(r => !!r && reportUuid(r.id) && r.targetKind === targetKind && r.targetId === targetId && r.status === 'upheld' && typeof r.reason === 'string' && validModerationDate(r.decidedAt)) && (d.next === null || (!!d.next && reportUuid(d.next.id) && validModerationDate(d.next.at) && d.rows.length === 25 && d.next.id === d.rows[d.rows.length - 1].id && d.next.at === d.rows[d.rows.length - 1].decidedAt))
}
