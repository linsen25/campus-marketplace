import { notificationTarget } from './notification-presentation'

// UI-only enrichment. Email templates and stored destinations are unchanged.
export function notificationUiTarget(
  value: unknown,
  type: string
): string | null {
  const target = notificationTarget(value)
  if (!target) return null
  const d = value as Record<string, unknown>
  if (
    d.section === 'messages' &&
    typeof d.offerId === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      d.offerId
    ) &&
    type !== 'new_message'
  )
    return `${target}&offer=${d.offerId}`
  // Order Detail already selects its authoritative current stage and terminal
  // history. Never use an older notification to force an invalid stage backward.
  return target
}


export const notificationWorkspaces = [
  'messages:buying', 'messages:selling', 'orders:purchases', 'orders:sales',
] as const
export type NotificationWorkspace = typeof notificationWorkspaces[number]
export type NotificationWorkspaceCounts = Record<NotificationWorkspace, number>
export function emptyNotificationWorkspaceCounts(): NotificationWorkspaceCounts {
  return { 'messages:buying': 0, 'messages:selling': 0, 'orders:purchases': 0, 'orders:sales': 0 }
}
export function notificationWorkspace(value: unknown): NotificationWorkspace | null {
  if (!notificationTarget(value)) return null
  const d = value as Record<string, unknown>
  const scope = `${d.section}:${d.destination}`
  return notificationWorkspaces.find((key) => key === scope) || null
}
export function notificationPath(value: unknown, eventType: string): string | null {
  if (!notificationTarget(value)) return null
  const scope = notificationWorkspace(value)
  if (scope) {
    const [section, role] = scope.split(':')
    return `${section === 'messages' ? 'Messages' : 'Orders'} › ${role === 'buying' || role === 'purchases' ? 'Buying' : 'Selling'}`
  }
  const d = value as Record<string, unknown>
  if (d.section === 'listing') return eventType === 'price_drop' ? 'Favorites › Saved listing' : 'Market › Listing'
  if (d.section === 'settings') return 'Settings › Payments & payouts'
  return null
}
