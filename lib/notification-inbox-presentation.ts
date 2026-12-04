import { notificationCategory } from './notification-category'
import type { NotificationCategory, NotificationItem } from './notification-category'
import { notificationPath } from './notification-navigation'
import { notificationCopy } from './notification-presentation'

export type InboxDateGroup = 'Today' | 'Yesterday' | 'Earlier'

// Compare local calendar dates, not rolling 24-hour intervals (including DST).
export function inboxDateGroup(value: string, now: number): InboxDateGroup {
  const today = new Date(now)
  today.setHours(0, 0, 0, 0)
  const yesterday = new Date(today)
  yesterday.setDate(yesterday.getDate() - 1)
  const received = new Date(value)
  received.setHours(0, 0, 0, 0)
  if (received.getTime() === today.getTime()) return 'Today'
  if (received.getTime() === yesterday.getTime()) return 'Yesterday'
  return 'Earlier'
}

// Keep the server's ordering and pagination intact, even for unusual timestamps.
export function inboxGroups(items: NotificationItem[], now: number) {
  const groups: { label: InboxDateGroup; items: NotificationItem[]; key: string }[] = []
  for (const item of items) {
    const label = inboxDateGroup(item.created_at, now)
    const last = groups[groups.length - 1]
    if (last?.label === label) last.items.push(item)
    else groups.push({ label, items: [item], key: `${label}:${groups.filter((group) => group.label === label).length}` })
  }
  return groups
}

export function inboxPresentation(item: NotificationItem) {
  const copy = notificationCopy(item.event_type)
  const path = notificationPath(item.destination, item.event_type)
  const category = notificationCategory(item)
  const icon: NotificationCategory | 'offer' = item.destination.section === 'messages' && /^(incoming_|offer_)/.test(item.event_type)
    ? 'offer' : category
  if (item.event_type === 'admin_customer_message' && item.destination.section === 'system' && typeof item.destination.customerSubject === 'string' && Array.from(item.destination.customerSubject).length <= 120 && item.destination.customerSubject.trim() && typeof item.destination.customerMessage === 'string' && Array.from(item.destination.customerMessage).length <= 1000 && item.destination.customerMessage.trim()) {
    return { title: item.destination.customerSubject, body: item.destination.customerMessage, path: null, icon: 'system' as const, subject: 'UU Customer Support', accessibleTitle: item.destination.customerSubject }
  }
  const title = item.event_type === 'new_message' && item.counterpartName
    ? `New message from ${item.counterpartName}` : copy.title
  const moderationMessage = ['content_report_reply','content_report_warning','content_report_correction'].includes(item.event_type) && item.destination.section === 'system' && typeof item.destination.moderationMessage === 'string' && Array.from(item.destination.moderationMessage).length <= 1000 && item.destination.moderationMessage.trim()
  const reportTarget = /^content_report_(received|upheld|dismissed|reply|warning|correction)$/.test(item.event_type) && item.destination.section === 'system' && typeof item.destination.reportTarget === 'string' && Array.from(item.destination.reportTarget).length <= 120 && item.destination.reportTarget.trim()
  const body = moderationMessage || (item.event_type === 'new_message' && item.counterpartName
    ? `${item.counterpartName} sent you a message${item.subjectTitle ? ` about ${item.subjectTitle}` : ''}.`
    : copy.body)
  return { title, body: reportTarget ? `Regarding: ${reportTarget} — ${body}` : body, path, icon, subject: reportTarget || item.subjectTitle || copy.body, accessibleTitle: copy.title }
}
