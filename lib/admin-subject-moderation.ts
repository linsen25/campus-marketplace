import { reportUuid, validReportText } from '@/lib/shop-report'

export type SubjectModerationAction =
  | 'pause'
  | 'resume'
  | 'restrict'
  | 'restore'
export type SubjectModerationStatus = {
  reportId: string
  subjectKind: 'shop' | 'seller'
  subjectId: string
  status: 'active' | 'paused' | 'restricted'
  canRestrict: boolean
  canRestore: boolean
  blockReason: string | null
}

export function subjectModerationBlockMessage(value: string | null) {
  if (value === 'active_offer_exists')
    return 'This Shop has an active Offer. Resolve it before pausing the Shop.'
  if (value === 'open_order_exists')
    return 'This Shop has an open Order. Existing transactions must be resolved first.'
  return value ? 'This account cannot be changed safely right now.' : ''
}

export function validSubjectModerationStatus(
  value: unknown,
  reportId: string
): value is SubjectModerationStatus {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const row = value as Record<string, unknown>
  return (
    row.reportId === reportId &&
    (row.subjectKind === 'shop' || row.subjectKind === 'seller') &&
    reportUuid(row.subjectId) &&
    (row.status === 'active' ||
      row.status === 'paused' ||
      row.status === 'restricted') &&
    typeof row.canRestrict === 'boolean' &&
    typeof row.canRestore === 'boolean' &&
    (row.blockReason === null || typeof row.blockReason === 'string')
  )
}

export function validSubjectModerationRequest(value: unknown): value is {
  viewerId: string
  actionId: string
  action: SubjectModerationAction
  reason: string
} {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const row = value as Record<string, unknown>
  return (
    Object.keys(row).every((key) =>
      ['viewerId', 'actionId', 'action', 'reason'].includes(key)
    ) &&
    reportUuid(row.viewerId) &&
    reportUuid(row.actionId) &&
    (row.action === 'pause' ||
      row.action === 'resume' ||
      row.action === 'restrict' ||
      row.action === 'restore') &&
    validReportText(row.reason) &&
    row.reason.trim().length > 0
  )
}
