import type { AdminAccess, AdminCursor } from '@/lib/admin-console'
import { reportUuid, validReportText } from '@/lib/shop-report'

export type AuditSource = 'report' | 'review' | 'mail' | 'contentSafety'
export type AuditCursor = {
  report: AdminCursor | null
  review: AdminCursor | null
  mail: AdminCursor | null
  contentSafety: AdminCursor | null
}
export type AuditRecord = {
  source: AuditSource
  id: string
  at: string
  targetKind: string
  target: string
  action: string
  actorId: string
  note: string
}
export type AuditPage = {
  access: AdminAccess
  rows: AuditRecord[]
  next: AuditCursor | null
  mailAvailable?: boolean
  contentSafetyAvailable?: boolean
}
type SourcePage = {
  access: AdminAccess
  rows: AuditRecord[]
  next: AdminCursor | null
}
export const auditPageSize = 25
export const initialAuditCursor: AuditCursor = {
  report: null,
  review: null,
  mail: null,
  contentSafety: null,
}

function stamp(value: string): [number, number] {
  const m =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.(\d{1,6}))?(?:Z|[+-]\d{2}:\d{2})$/.exec(
      value
    )
  const ms = Date.parse(value)
  if (!m || !Number.isFinite(ms)) throw new Error('Invalid audit time.')
  // Date.parse truncates PostgreSQL microseconds; preserve the remaining digits.
  return [ms, Number((m[1] || '').padEnd(6, '0').slice(3))]
}
export function validAuditTime(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 45) return false
  try {
    stamp(value)
    return true
  } catch {
    return false
  }
}
export function parseAuditCursor(at: unknown, id: unknown): AdminCursor | null {
  if (at === undefined && id === undefined) return null
  if (!validAuditTime(at) || !reportUuid(id))
    throw new Error('Invalid audit cursor.')
  return { at, id }
}
const desc = (a: string, b: string) => (a > b ? -1 : a < b ? 1 : 0)
export function compareAudit(a: AuditRecord, b: AuditRecord): number {
  const x = stamp(a.at),
    y = stamp(b.at)
  return (
    y[0] - x[0] ||
    y[1] - x[1] ||
    desc(a.id.toLowerCase(), b.id.toLowerCase()) ||
    desc(a.source, b.source)
  )
}
const sameCursor = (a: AdminCursor, b: AdminCursor) =>
  a.at === b.at && a.id.toLowerCase() === b.id.toLowerCase()
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
function readAccess(value: unknown, actor: string): AdminAccess {
  if (
    !record(value) ||
    value.viewerId !== actor ||
    value.audit !== true ||
    (value.role !== 'administrator' && value.role !== 'auditor') ||
    typeof value.reports !== 'boolean' ||
    typeof value.platform !== 'boolean' ||
    value.platform !== (value.role === 'administrator')
  )
    throw new Error('Invalid audit permission receipt.')
  return {
    viewerId: actor,
    role: value.role,
    reports: value.reports,
    audit: true,
    platform: value.platform,
  }
}
export function readAuditSource(
  value: unknown,
  source: AuditSource,
  actor: string,
  before: AdminCursor | null
): SourcePage {
  if (
    !record(value) ||
    !Array.isArray(value.rows) ||
    value.rows.length > auditPageSize
  )
    throw new Error('Invalid audit page.')
  const access = readAccess(value.access, actor)
  const rows: AuditRecord[] = value.rows.map((row: unknown) => {
    if (
      !record(row) ||
      !reportUuid(row.id) ||
      !validReportText(row.note) ||
      !row.note.trim()
    )
      throw new Error('Invalid audit row.')
    if (source === 'report') {
      if (
        row.moderation_action !== null &&
        row.moderation_action !== undefined
      ) {
        const labels: Record<string, string> = {
          remove: 'Listing removed',
          pause: 'Shop paused',
          resume: 'Shop resumed',
          restrict: 'New transactions restricted',
        }
        const allowed =
          row.moderation_action === 'remove'
            ? row.targetKind === 'product'
            : row.moderation_action === 'restore'
            ? row.targetKind === 'product' || row.targetKind === 'seller'
            : row.moderation_action === 'pause' ||
              row.moderation_action === 'resume'
            ? row.targetKind === 'shop'
            : row.moderation_action === 'restrict' &&
              row.targetKind === 'seller'
        if (
          !validAuditTime(row.decidedAt) ||
          !reportUuid(row.moderatorId) ||
          typeof row.targetKind !== 'string' ||
          !allowed ||
          typeof row.targetName !== 'string' ||
          typeof row.moderation_action !== 'string' ||
          !Object.prototype.hasOwnProperty.call(
            labels,
            row.moderation_action
          ) ||
          row.decision !== null ||
          row.communication !== null
        )
          throw new Error('Invalid moderation audit row.')
        const label =
          row.moderation_action === 'restore'
            ? row.targetKind === 'seller'
              ? 'Restriction lifted'
              : 'Listing restored'
            : labels[row.moderation_action]
        return {
          source,
          id: row.id,
          at: row.decidedAt,
          targetKind: row.targetKind,
          target: row.targetName,
          action: label,
          actorId: row.moderatorId,
          note: row.note,
        }
      }
      if (row.communication !== null && row.communication !== undefined) {
        const labels: Record<string, string> = {
          reply: 'Reply to reporter',
          warning: 'Warning to content owner',
          correction: 'Correction requested',
        }
        if (
          !validAuditTime(row.decidedAt) ||
          !reportUuid(row.moderatorId) ||
          typeof row.targetKind !== 'string' ||
          !['product', 'shop', 'seller', 'review'].includes(row.targetKind) ||
          typeof row.targetName !== 'string' ||
          typeof row.communication !== 'string' ||
          !Object.prototype.hasOwnProperty.call(labels, row.communication) ||
          row.decision !== null
        )
          throw new Error('Invalid communication audit row.')
        return {
          source,
          id: row.id,
          at: row.decidedAt,
          targetKind: row.targetKind,
          target: row.targetName,
          action: labels[row.communication],
          actorId: row.moderatorId,
          note: row.note,
        }
      }
      if (
        !validAuditTime(row.decidedAt) ||
        !reportUuid(row.moderatorId) ||
        typeof row.targetKind !== 'string' ||
        !['product', 'shop', 'seller', 'review'].includes(row.targetKind) ||
        typeof row.targetName !== 'string' ||
        (row.decision !== 'upheld' && row.decision !== 'dismissed')
      )
        throw new Error('Invalid report audit row.')
      return {
        source,
        id: row.id,
        at: row.decidedAt,
        targetKind: row.targetKind,
        target: row.targetName,
        action:
          row.decision === 'upheld' ? 'Report upheld' : 'Report dismissed',
        actorId: row.moderatorId,
        note: row.note,
      }
    }
    if (source === 'mail') {
      if (
        !validAuditTime(row.at) ||
        !reportUuid(row.actorId) ||
        typeof row.targetKind !== 'string' ||
        !['product', 'shop', 'seller', 'review'].includes(row.targetKind) ||
        typeof row.targetName !== 'string' ||
        typeof row.action !== 'string' ||
        !['requested', 'retried', 'accepted', 'retryable', 'failed'].includes(
          row.action
        )
      )
        throw new Error('Invalid mail audit row.')
      const labels: Record<string, string> = {
        requested: 'Correction email requested',
        retried: 'Correction email retried',
        accepted: 'Correction email accepted by Resend',
        retryable: 'Correction email retryable',
        failed: 'Correction email failed',
      }
      return {
        source,
        id: row.id,
        at: row.at,
        targetKind: row.targetKind,
        target: row.targetName,
        action: labels[row.action],
        actorId: row.actorId,
        note: row.note,
      }
    }
    if (source === 'contentSafety') {
      if (
        !validAuditTime(row.at) ||
        !reportUuid(row.actorId) ||
        typeof row.targetKind !== 'string' ||
        !['listing_text', 'shop_text', 'profile_text', 'review_text', 'review_reply'].includes(row.targetKind) ||
        typeof row.target !== 'string' ||
        typeof row.action !== 'string' ||
        !['approved', 'rejected'].includes(row.action)
      )
        throw new Error('Invalid content safety audit row.')
      return {
        source,
        id: row.id,
        at: row.at,
        targetKind: row.targetKind,
        target: row.target,
        action: row.action === 'approved' ? 'Content approved' : 'Content rejected',
        actorId: row.actorId,
        note: row.note,
      }
    }
    if (
      !validAuditTime(row.createdAt) ||
      !reportUuid(row.actorId) ||
      !reportUuid(row.reviewId) ||
      (row.previousStatus !== 'visible' && row.previousStatus !== 'hidden') ||
      (row.nextStatus !== 'visible' && row.nextStatus !== 'hidden') ||
      row.previousStatus === row.nextStatus
    )
      throw new Error('Invalid review audit row.')
    return {
      source,
      id: row.id,
      at: row.createdAt,
      targetKind: 'review',
      target: row.reviewId,
      action: row.nextStatus === 'hidden' ? 'Review hidden' : 'Review restored',
      actorId: row.actorId,
      note: row.note,
    }
  })
  let last = before
    ? { ...rows[0], source, id: before.id, at: before.at }
    : null
  for (const row of rows) {
    if (last && compareAudit(last, row) >= 0)
      throw new Error('Invalid audit order.')
    last = row
  }
  let next: AdminCursor | null = null
  if (value.next !== null) {
    if (
      !record(value.next) ||
      !validAuditTime(value.next.at) ||
      !reportUuid(value.next.id) ||
      rows.length !== auditPageSize
    )
      throw new Error('Invalid audit continuation.')
    next = { at: value.next.at, id: value.next.id }
    const tail = rows[rows.length - 1]
    if (!sameCursor(next, tail)) throw new Error('Invalid audit continuation.')
  }
  return { access, rows, next }
}
export function mergeAuditPages(
  report: SourcePage,
  review: SourcePage,
  mail: SourcePage,
  contentSafety: SourcePage,
  before: AuditCursor
): AuditPage {
  for (const page of [review, mail, contentSafety])
    if (
      report.access.viewerId !== page.access.viewerId ||
      report.access.role !== page.access.role ||
      report.access.reports !== page.access.reports ||
      report.access.platform !== page.access.platform
    )
      throw new Error('Audit access changed.')
  const rows = [...report.rows, ...review.rows, ...mail.rows, ...contentSafety.rows]
    .sort(compareAudit)
    .slice(0, auditPageSize)
  const next: AuditCursor = { ...before }
  let reports = 0,
    reviews = 0,
    mails = 0,
    contentSafetyCount = 0
  for (const row of rows) {
    next[row.source] = { at: row.at, id: row.id }
    if (row.source === 'report') reports++
    else if (row.source === 'review') reviews++
    else if (row.source === 'mail') mails++
    else contentSafetyCount++
  }
  // Only advance each source past records actually emitted, not the whole fetched page.
  const more =
    reports < report.rows.length ||
    reviews < review.rows.length ||
    mails < mail.rows.length ||
    contentSafetyCount < contentSafety.rows.length ||
    report.next !== null ||
    review.next !== null ||
    mail.next !== null ||
    contentSafety.next !== null
  return { access: report.access, rows, next: more ? next : null }
}
