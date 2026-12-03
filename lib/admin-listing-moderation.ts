import { reportUuid, validReportText } from '@/lib/shop-report'

export type ListingModerationAction = 'remove' | 'restore'
export type ListingModerationStatus = {
  reportId: string
  listingId: string
  status: 'active' | 'removed'
  canRemove: boolean
  canRestore: boolean
  blockReason: string | null
  removedAt: string | null
  restoredAt: string | null
}

const reasonMessages: Record<string, string> = {
  active_offer_exists:
    'This listing has an active Offer. Resolve it before removing the listing.',
  open_order_exists:
    'This listing has an active Order. Existing transactions must be resolved first.',
  listing_not_removable: 'This listing is no longer eligible for removal.',
  listing_archived:
    'Archived Shop listings cannot be restored through moderation.',
}

export function moderationBlockMessage(value: string | null) {
  return value
    ? reasonMessages[value] ||
        'This listing cannot be changed safely right now.'
    : ''
}

export function validListingModerationStatus(
  value: unknown,
  reportId: string
): value is ListingModerationStatus {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const row = value as Record<string, unknown>
  return (
    row.reportId === reportId &&
    reportUuid(row.listingId) &&
    (row.status === 'active' || row.status === 'removed') &&
    typeof row.canRemove === 'boolean' &&
    typeof row.canRestore === 'boolean' &&
    (row.blockReason === null || typeof row.blockReason === 'string') &&
    (row.removedAt === null || typeof row.removedAt === 'string') &&
    (row.restoredAt === null || typeof row.restoredAt === 'string')
  )
}

export function validListingModerationRequest(value: unknown): value is {
  viewerId: string
  actionId: string
  action: ListingModerationAction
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
    (row.action === 'remove' || row.action === 'restore') &&
    validReportText(row.reason) &&
    row.reason.trim().length > 0
  )
}
