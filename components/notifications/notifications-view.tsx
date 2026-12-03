import { ContentReadError } from '@/components/listings/content-state-error'
import { AnimatePresence, m, useReducedMotion } from 'framer-motion'
import {
  Bell,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Clock3,
  Filter,
  Handshake,
  MessageCircle,
  Package,
  Tag,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import FilterInteraction from '@/components/filter-interaction'
import { WorkspaceEmpty } from '@/components/listings/workspace-empty'
import { FadingDialog } from '@/components/ui/fading-dialog'
import { SegmentedContent } from '@/components/ui/segmented-content'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Skeleton } from '@/components/ui/skeleton'
import { StatefulButton } from '@/components/velora/stateful-button'
import ShiningButton from '@/components/animata/button/shining-button'
import { marketplaceRequest } from '@/lib/listings-api'
import {
  notificationTime,
} from '@/lib/notification-category'
import type {
  NotificationCategory,
  NotificationItem,
} from '@/lib/notification-category'
import { inboxGroups, inboxPresentation } from '@/lib/notification-inbox-presentation'

import { NotificationListingProvenance } from './notification-listing-provenance'
import { useNotifications } from './notification-state'
import type { Feed } from './notification-state'
import styles from './notifications-view.module.css'

const inboxIcons = {
  message: { label: 'Message', icon: MessageCircle },
  offer: { label: 'Offer', icon: Handshake },
  order: { label: 'Order', icon: Package },
  listing: { label: 'Listing', icon: Tag },
  system: { label: 'System', icon: Bell },
}
function NotificationType({ item }: { item: NotificationItem }) {
  const type = inboxPresentation(item).icon
  const { label, icon: Icon } = inboxIcons[type]
  return (
    <span className={`${styles.category} ${styles[type]}`} title={label}>
      <Icon size={22} aria-hidden={true} />
      <span className={styles.visuallyHidden}>{label}</span>
    </span>
  )
}
function NotificationsFilter({
  category,
  status,
  disabled,
  onApply,
}: {
  category: string
  status: string
  disabled: boolean
  onApply: (
    category: NotificationCategory | '',
    status: '' | 'read' | 'unread'
  ) => void
}) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState({ category, status })
  const reset = () => setDraft({ category: '', status: '' })
  const close = () => setOpen(false)
  return (
    <FilterInteraction
      label="Filter"
      appearance="market"
      panelTheme="light"
      topLayer={true}
      isOpen={open}
      disabled={disabled}
      triggerClassName={styles.filterTrigger}
      hasChevron={true}
      panelClassName={styles.filterPanel}
      triggerContent={
        <>
          <Filter size={16} aria-hidden={true} />
          Filter
          <ChevronDown size={14} aria-hidden={true} />
        </>
      }
      onOpenChange={(nextOpen) => {
        if (nextOpen) setDraft({ category, status })
        setOpen(nextOpen)
      }}
    >
      <form
        className={styles.filterOptions}
        onSubmit={(event) => {
          event.preventDefault()
          onApply(
            draft.category as NotificationCategory | '',
            draft.status as '' | 'read' | 'unread'
          )
          close()
        }}
      >
        <header className={styles.filterHeader}>
          <h2>Filters</h2>
          <button
            type="button"
            className={styles.filterClose}
            aria-label="Close filters"
            onClick={close}
          >
            <X size={18} aria-hidden={true} />
          </button>
        </header>
        <div className={styles.filterDivider} />
        <div className={styles.filterBody}>
          <fieldset>
            <legend>Category</legend>
            {[
              ['', 'All notifications'],
              ['message', 'Messages'],
              ['order', 'Orders'],
              ['listing', 'Listings'],
              ['system', 'System'],
            ].map(([value, label]) => (
              <label key={value}>
                <input
                  type="radio"
                  name="notification-category"
                  checked={draft.category === value}
                  disabled={disabled}
                  onChange={() =>
                    setDraft((current) => ({ ...current, category: value }))
                  }
                />
                <span>{label}</span>
              </label>
            ))}
          </fieldset>
          <fieldset>
            <legend>Status</legend>
            {[
              ['', 'All status'],
              ['unread', 'Unread'],
              ['read', 'Read'],
            ].map(([value, label]) => (
              <label key={value}>
                <input
                  type="radio"
                  name="notification-status"
                  checked={draft.status === value}
                  disabled={disabled}
                  onChange={() =>
                    setDraft((current) => ({ ...current, status: value }))
                  }
                />
                <span>{label}</span>
              </label>
            ))}
          </fieldset>
        </div>
        <div className={styles.filterDivider} />
        <footer className={styles.filterActions}>
          <button type="button" className={styles.reset} onClick={reset}>
            Reset
          </button>
          <ShiningButton
            type="submit"
            variant="purple"
            widthMode="full"
            showArrow={false}
            size="compact"
            disabled={disabled}
          >
            Apply filters
          </ShiningButton>
        </footer>
      </form>
    </FilterInteraction>
  )
}
export function NotificationsView() {
  const state = useNotifications()
  if (!state)
    return <WorkspaceEmpty>Sign in to view notifications.</WorkspaceEmpty>
  return <NotificationContent />
}
// eslint-disable-next-line complexity -- Existing inbox actions, filters and selection share one authoritative feed.
function NotificationContent() {
  const state = useNotifications()!
  const reducedMotion = useReducedMotion()
  const busy = useRef(false)
  const [opening, setOpening] = useState(false)
  const [selected, setSelected] = useState<NotificationItem | null>(null)
  const [selectionMode, setSelectionMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [confirmAllRead, setConfirmAllRead] = useState(false)
  const [reportError, setReportError] = useState('')
  const [managing, setManaging] = useState(false)
  const managementBusy = useRef(false)
  const selectionSummary = useRef<HTMLParagraphElement>(null)
  const [notice, setNotice] = useState('')
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000)
    return () => clearInterval(timer)
  }, [])
  const {
    feed,
    markRead,
    loading,
    refreshing,
    error,
    more,
    refresh,
    setError,
    setFeed,
    setMore,
    version,
    mounted,
    category,
    status,
    setStatus,
    setFilters,
    pagesLoaded,
    ownerRef,
    isDemo,
    workspaceError,
  } = state
  const segmentedStatus = status === 'unread' ? 'unread' : 'all'
  // The remote endpoint is paged and intentionally has no total-count field.
  // Do not turn a page length into an All badge. The local demo is complete.
  const allCount = feed.totalCount
  const chosen = feed.notifications.filter((n) => selectedIds.includes(n.id))
  useEffect(() => {
    setSelectedIds((current) => {
      const next = current.filter((id) =>
        feed.notifications.some((n) => n.id === id)
      )
      return next.length === current.length ? current : next
    })
  }, [feed.notifications])
  const resetSelection = () => {
    setSelectedIds([])
    setConfirmDelete(false)
    setConfirmAllRead(false)
    setNotice('')
  }
  async function batch(action: 'delete' | 'markRead') {
    if (managementBusy.current) return
    const ids = chosen
      .filter((n) => action === 'delete' || !n.read_at)
      .map((n) => n.id)
    if (!ids.length) return
    managementBusy.current = true
    const actor = ownerRef.current
    setManaging(true)
    try {
      const result = await marketplaceRequest<{ unreadCount: number }>(
        '/api/notifications',
        'POST',
        { action, ids }
      )
      if (!mounted.current || ownerRef.current !== actor) return
      setFeed((current) => ({
        ...current,
        unreadCount: result.unreadCount,
        notifications:
          action === 'delete'
            ? current.notifications.filter((n) => !ids.includes(n.id))
            : current.notifications,
      }))
      setSelectedIds([])
      setConfirmDelete(false)
      setNotice(
        action === 'delete'
          ? `Deleted ${ids.length} notification${ids.length === 1 ? '' : 's'}.`
          : 'Selected notifications marked as read.'
      )
      await refresh()
      selectionSummary.current?.focus()
    } catch (e) {
      if (!mounted.current || ownerRef.current !== actor) return
      setError(
        action === 'delete'
          ? 'Unable to delete notifications. Please retry.'
          : 'Unable to mark notifications read. Please retry.'
      )
      throw e
    } finally {
      managementBusy.current = false
      setManaging(false)
    }
  }
  const report =
    selected &&
    (feed.notifications.find((n) => n.id === selected.id) || selected)
  function open(item: NotificationItem) {
    if (busy.current || managementBusy.current) return
    setConfirmAllRead(false)
    setReportError('')
    setSelected(item)
  }
  function closeReport() {
    if (busy.current) return
    setReportError('')
    setSelected(null)
  }
  async function completeReport(item: NotificationItem) {
    if (busy.current || managementBusy.current) return
    const actor = ownerRef.current
    busy.current = true
    setOpening(true)
    setReportError('')
    try {
      if (!item.read_at) await markRead(item)
      if (mounted.current && ownerRef.current === actor) setSelected(null)
    } catch {
      if (mounted.current && ownerRef.current === actor)
        setReportError('Unable to mark this notification read. Please retry.')
    } finally {
      busy.current = false
      setOpening(false)
    }
  }
  async function confirmMarkAllRead() {
    if (!selectionMode || !confirmAllRead || managementBusy.current || busy.current || isDemo || loading || feed.unreadCount === 0) return
    const actor = ownerRef.current
    managementBusy.current = true
    setManaging(true)
    try {
      await marketplaceRequest('/api/notifications', 'POST', { action: 'markAllRead' })
      if (!mounted.current || ownerRef.current !== actor) return
      setConfirmAllRead(false)
      setNotice('All notifications marked as read.')
      await refresh()
    } catch {
      if (mounted.current && ownerRef.current === actor)
        setError('Unable to mark notifications read. Please retry.')
    } finally {
      managementBusy.current = false
      setManaging(false)
    }
  }
  return (
    <section className={styles.center} aria-label="Notifications feed">
      <div className={styles.toolbar}>
        <SegmentedControl
          className={styles.statusTabs}
          ariaLabel="Notification status"
          value={segmentedStatus}
          disabled={managing}
          items={[
            { value: 'all', label: 'All', count: allCount },
            { value: 'unread', label: 'Unread', count: feed.unreadCount },
          ]}
          onChange={(value) => {
            resetSelection()
            setStatus(value === 'unread' ? 'unread' : '')
          }}
        />
        <div className={styles.toolbarRight}>
          {selectionMode && (
            <ShiningButton
              type="button"
              variant="purple"
              widthMode="intrinsic"
              showArrow={false}
              size="compact"
              disabled={loading || managing || opening || isDemo || (selectionMode && chosen.length > 0 ? !chosen.some((n) => !n.read_at) : feed.unreadCount === 0)}
              loading={managing}
              onClick={() => {
                if (selectionMode && chosen.length > 0) {
                  void batch('markRead').catch(() => {})
                } else if (!managementBusy.current && !busy.current) {
                  setConfirmAllRead(true)
                  setConfirmDelete(false)
                  setNotice('')
                }
              }}
            >
              <CheckCheck size={16} aria-hidden={true} />
              {selectionMode && chosen.length > 0 ? 'Mark as read' : 'Mark all as read'}
            </ShiningButton>
          )}
          <NotificationsFilter
            category={category}
            status={status}
            disabled={managing}
            onApply={(nextCategory, nextStatus) => {
              resetSelection()
              setFilters(nextCategory, nextStatus)
            }}
          />
          <button
            type="button"
            className={styles.selectMode}
            disabled={managing || isDemo}
            aria-pressed={selectionMode}
            aria-label={selectionMode ? 'Done' : 'Select'}
            onClick={() => {
              resetSelection()
              setSelectionMode((value) => !value)
            }}
          >
            <span className={styles.selectionLabels} aria-hidden="true">
              <m.span
                initial={false}
                animate={{ opacity: selectionMode ? 0 : 1 }}
                transition={{ duration: reducedMotion ? 0 : 0.16 }}
              >
                Select
              </m.span>
              <m.span
                initial={false}
                animate={{ opacity: selectionMode ? 1 : 0 }}
                transition={{ duration: reducedMotion ? 0 : 0.16 }}
              >
                Done
              </m.span>
            </span>
            <ChevronDown size={14} aria-hidden={true} className={styles.selectionChevron} />
          </button>
        </div>
        <p
          ref={selectionSummary}
          tabIndex={-1}
          className={styles.helper}
          aria-live="polite"
        >
          {chosen.length > 0 && `${chosen.length} selected`}
        </p>
        {selectionMode && chosen.length > 0 && (
          <div className={styles.selectionTools}>
            <div className={styles.batchActions}>
              <button
                type="button"
                className={styles.delete}
                disabled={managing}
                onClick={() => {
                  setConfirmAllRead(false)
                  setConfirmDelete(true)
                }}
              >
                Delete
              </button>
            </div>
          </div>
        )}
      </div>
      {confirmAllRead && (
        <div className={styles.confirmation} role="group" aria-label="Confirm mark all as read">
          <p>Mark all notifications as read? This also includes notifications outside the current filter.</p>
          <button type="button" disabled={managing} onClick={() => setConfirmAllRead(false)}>Cancel</button>
          <ShiningButton type="button" variant="purple" size="compact" widthMode="intrinsic" showArrow={false}
            disabled={managing || loading || feed.unreadCount === 0}
            loading={managing}
            onClick={() => void confirmMarkAllRead()}>Confirm mark all as read</ShiningButton>
        </div>
      )}
      {confirmDelete && chosen.length > 0 && (
        <div
          className={styles.confirmation}
          role="group"
          aria-label="Confirm notification deletion"
        >
          <p>
            Delete {chosen.length} notification{chosen.length === 1 ? '' : 's'}?
            This only removes inbox items.
          </p>
          <button
            type="button"
            disabled={managing}
            onClick={() => {
              setConfirmDelete(false)
              selectionSummary.current?.focus()
            }}
          >
            Cancel
          </button>
          <StatefulButton
            className={styles.delete}
            disabled={managing}
            onClick={() => batch('delete')}
          >
            Delete notifications
          </StatefulButton>
        </div>
      )}
      {workspaceError && (
        <p className={styles.notice} role="status">
          {workspaceError}{' '}
          <button type="button" onClick={() => void refresh()}>Retry unread counts</button>
        </p>
      )}
      {notice && (
        <p className={styles.notice} role="status">
          {notice}
        </p>
      )}
      {/* Notification content slide animation */}
      <SegmentedContent
        value={segmentedStatus}
        index={segmentedStatus === 'unread' ? 1 : 0}
      >
        {(loading || (refreshing && !feed.notifications.length)) && !error && (
          <div role="status" aria-label="Loading notifications">
            <Skeleton style={{ height: 56, marginBottom: 8 }} />
            <Skeleton style={{ height: 56 }} />
          </div>
        )}
        {error && (
          <ContentReadError title="Notifications unavailable" message={error} compact={feed.notifications.length > 0} disabled={refreshing} onRetry={() => { if (error === 'Unable to load notifications. Please retry.') setError(''); void refresh() }} />
        )}
        {!loading && !refreshing && !error && !feed.notifications.length && (
          <WorkspaceEmpty>
            {category || status
              ? 'No notifications match these filters.'
              : 'No notifications yet. Important updates about offers, messages, and orders will appear here.'}
          </WorkspaceEmpty>
        )}
        {inboxGroups(feed.notifications, now).map((group) => (
          <div className={styles.dateGroup} key={group.key}>
            <h3 className={styles.groupHeading}>{group.label}</h3>
            <ul className={styles.list} aria-label={group.label} data-selection={selectionMode || undefined}>
          {group.items.map((item) => {
            const { title, subject, path, accessibleTitle } = inboxPresentation(item)
            return (
              <li
                key={item.id}
                className={styles.row}
                data-unread={!item.read_at || undefined}
              >
                {selectionMode && (
                  <input
                    className={styles.checkbox}
                    type="checkbox"
                    aria-label={`Select ${accessibleTitle}`}
                    checked={selectedIds.includes(item.id)}
                    disabled={
                      managing ||
                      (!selectedIds.includes(item.id) && chosen.length >= 500)
                    }
                    onChange={(e) => {
                      setConfirmDelete(false)
                      setConfirmAllRead(false)
                      setSelectedIds((current) =>
                        e.target.checked
                          ? [...current, item.id]
                          : current.filter((id) => id !== item.id)
                      )
                    }}
                  />
                )}
                <button
                  type="button"
                  className={styles.rowOpen}
                  disabled={managing}
                  aria-disabled={opening || managing}
                  aria-label={`Open notification: ${accessibleTitle}`}
                  onClick={() => open(item)}
                >
                  <NotificationType item={item} />
                  <span className={styles.rowText}>
                    <strong className={styles.summary}>{title}</strong>
                    <span className={styles.bodySummary}>{subject}</span>
                    <NotificationListingProvenance provenance={item.listingProvenance} />
                    {path && <span className={styles.rowPath}>{path}</span>}
                  </span>
                  <span className={styles.rowMeta}>
                    <time dateTime={item.created_at} title={new Date(item.created_at).toLocaleString()}>
                      {notificationTime(item.created_at, now) === 'now'
                        ? 'now'
                        : `${notificationTime(item.created_at, now)} ago`}
                    </time>
                    <span className={styles.unreadDot} data-read={Boolean(item.read_at) || undefined} aria-label={!item.read_at ? "Unread" : undefined} aria-hidden={Boolean(item.read_at) || undefined} />
                  </span>
                  <ChevronRight
                    className={styles.chevron}
                    size={18}
                    aria-hidden={true}
                  />
                </button>
              </li>
            )
          })}
            </ul>
          </div>
        ))}
        {more && (
          <StatefulButton
            disabled={refreshing || managing}
            onClick={async () => {
              const request = version.current
              const last = feed.notifications[feed.notifications.length - 1]
              const cursor = feed.nextCursor || {
                before: last.created_at,
                beforeId: last.id,
              }
              const query = new URLSearchParams({
                ...cursor,
                ...(category ? { category } : {}),
                ...(status ? { status } : {}),
              })
              try {
                const data = await marketplaceRequest<Feed>(
                  `/api/notifications?${query}`,
                  'GET'
                )
                if (mounted.current && request === version.current) {
                  setFeed((current) => ({
                    ...data,
                    notifications: [
                      ...current.notifications,
                      ...data.notifications.filter(
                        (n) => !current.notifications.some((v) => v.id === n.id)
                      ),
                    ],
                  }))
                  pagesLoaded.current += 1
                  setMore(data.hasMore ?? data.notifications.length === 50)
                }
              } catch (e) {
                setError('Unable to load more notifications. Please retry.')
                throw e
              }
            }}
          >
            Load more
          </StatefulButton>
        )}
      </SegmentedContent>

      <AnimatePresence>
        {report && (
          <FadingDialog
            className={styles.report}
            aria-labelledby="notification-report-title"
            focusAtTop={true}
            onRequestClose={closeReport}
          >
            <header className={styles.reportHeader}>
              <NotificationType item={report} />
              <button
                type="button"
                aria-label="Close notification detail"
                disabled={opening}
                onClick={closeReport}
              >
                <X size={20} aria-hidden={true} />
              </button>
            </header>
            <div className={styles.reportContent}>
              <h3 id="notification-report-title">
                {inboxPresentation(report).title}
              </h3>
              <NotificationListingProvenance
                provenance={report.listingProvenance}
              />
              <p>{inboxPresentation(report).body}</p>
              {report.subjectTitle && !inboxPresentation(report).path && (
                <p>{report.subjectTitle}</p>
              )}
              {inboxPresentation(report).path && (
                <div className={styles.destinationPath}>
                  <span>Where to find it</span>
                  <strong>{inboxPresentation(report).path}</strong>
                  {report.subjectTitle && <p>{report.subjectTitle}</p>}
                </div>
              )}
              <div className={styles.received}>
                <Clock3 size={17} aria-hidden={true} />
                <dl>
                  <dt>Received</dt>
                  <dd>
                    <time dateTime={report.created_at}>
                      {new Date(report.created_at).toLocaleString()}
                    </time>
                  </dd>
                  {typeof report.original_price_cents === 'number' && (
                    <>
                      <dt>Original asking price</dt>
                      <dd>{money(report.original_price_cents)}</dd>
                    </>
                  )}
                  {typeof report.latest_price_cents === 'number' && (
                    <>
                      <dt>Updated asking price</dt>
                      <dd>{money(report.latest_price_cents)}</dd>
                    </>
                  )}
                </dl>
              </div>
              {reportError && <p role="alert">{reportError}</p>}
            </div>
            <footer className={styles.reportActions}>
              <ShiningButton variant="purple" widthMode="full" showArrow={false}
                disabled={opening || managing} loading={opening}
                onClick={() => void completeReport(report)}>{opening ? 'Saving…' : 'Done'}</ShiningButton>
            </footer>
          </FadingDialog>
        )}
      </AnimatePresence>
    </section>
  )
}
function money(cents: number) {
  return new Intl.NumberFormat('en-CA', {
    style: 'currency',
    currency: 'CAD',
    currencyDisplay: 'code',
  }).format(cents / 100)
}
