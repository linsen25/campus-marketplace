import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import type { ReactNode } from 'react'

import { useMarketplaceSession } from '@/components/listings/marketplace-session'
import { marketplaceRequest } from '@/lib/listings-api'
import { connectMessagesRealtime } from '@/lib/messages-realtime'
import { emptyNotificationWorkspaceCounts } from '@/lib/notification-navigation'
import type { NotificationWorkspace, NotificationWorkspaceCounts } from '@/lib/notification-navigation'
import type {
  NotificationCategory,
  NotificationItem,
} from '@/lib/notification-category'

import { NotificationPopups } from './notification-popups'
import {
  createNotificationDemoFeed,
  filterNotificationDemoFeed,
  notificationDemoEnabledFor,
} from './notification-demo'
import { useNotificationPopups } from './use-notification-popups'
import { useNotificationPreferences } from './use-notification-preferences'

export type Feed = {
  notifications: NotificationItem[]
  unreadCount: number
  /** Present only when the source can prove a full, not paged, total. */
  totalCount?: number
  hasMore?: boolean
  nextCursor?: { before: string; beforeId: string } | null
}

const Context = createContext<ReturnType<typeof useNotificationState> | null>(
  null
)
export function useNotifications() {
  return useContext(Context)
}
function useNotificationState(userId: string | undefined) {
  const preferences = useNotificationPreferences(userId)
  const popups = useNotificationPopups(
    userId,
    preferences.data?.inApp === true,
    preferences.data?.sounds === true
  )
  const { hydrate, receive, logout: clearPopups } = popups
  const preferenceRefresh = preferences.refresh
  const ownerRef = useRef(userId)
  ownerRef.current = userId
  const [owner, setOwner] = useState(userId)
  const [feed, setFeed] = useState<Feed>({ notifications: [], unreadCount: 0 })
  const [workspaceCounts, setWorkspaceCounts] = useState(emptyNotificationWorkspaceCounts)
  const [workspaceError, setWorkspaceError] = useState('')
  const demoFeed = useRef<Feed | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [more, setMore] = useState(false)
  const [category, setCategoryState] = useState<NotificationCategory | ''>('')
  const categoryRef = useRef<NotificationCategory | ''>('')
  const [status, setStatusState] = useState<'' | 'read' | 'unread'>('unread')
  const statusRef = useRef<'' | 'read' | 'unread'>('unread')
  const pagesLoaded = useRef(1)
  const version = useRef(0)
  const mounted = useRef(false)
  const refresh = useCallback(async () => {
    const request = ++version.current
    if (mounted.current) setRefreshing(true)
    try {
      if (notificationDemoEnabledFor(ownerRef.current)) {
        const source = demoFeed.current || createNotificationDemoFeed()
        demoFeed.current = source
        const data = filterNotificationDemoFeed(
          source,
          categoryRef.current,
          statusRef.current
        )
        if (mounted.current && request === version.current) {
          setFeed(data)
          setMore(false)
          setError('')
        }
        return
      }
      const params = new URLSearchParams()
      if (categoryRef.current) params.set('category', categoryRef.current)
      if (statusRef.current) params.set('status', statusRef.current)
      let data: Feed = { notifications: [], unreadCount: 0 }
      const notifications: NotificationItem[] = []
      let hasMore = false
      // Revalidate the loaded window, retaining its authoritative continuation.
      for (let page = 0; page < pagesLoaded.current; page++) {
        data = await marketplaceRequest<Feed>(
          `/api/notifications${params.toString() ? `?${params}` : ''}`,
          'GET'
        )
        if (!mounted.current || request !== version.current) return
        const fresh = data.notifications.filter(
          (n) => !notifications.some((v) => v.id === n.id)
        )
        notifications.push(...fresh)
        hasMore = data.hasMore ?? data.notifications.length === 50
        if (!hasMore || !fresh.length) break
        const last = data.notifications[data.notifications.length - 1]
        params.set('before', data.nextCursor?.before || last.created_at)
        params.set('beforeId', data.nextCursor?.beforeId || last.id)
      }
      data = { ...data, notifications }
      const counts = await marketplaceRequest<{ counts: NotificationWorkspaceCounts }>(
        '/api/notifications?workspaceSummary=1', 'GET'
      ).then((data) => data.counts, () => null)
      if (mounted.current && request === version.current) {
        hydrate(data.notifications)
        if (counts) {
          setWorkspaceCounts(counts)
          setWorkspaceError('')
        } else setWorkspaceError('Unable to refresh unread counts. Please retry.')
        setFeed(data)
        setMore(hasMore)
        setError('')
      }
    } catch {
      if (mounted.current && request === version.current)
        setError('Unable to load notifications. Please retry.')
    } finally {
      if (mounted.current && request === version.current) {
        setLoading(false)
        setRefreshing(false)
      }
    }
  }, [hydrate])
  const recover = useCallback(async () => {
    await preferenceRefresh()
    await refresh()
  }, [preferenceRefresh, refresh])
  const setCategory = (value: NotificationCategory | '') => {
    if (categoryRef.current === value) return
    categoryRef.current = value
    setCategoryState(value)
    pagesLoaded.current = 1
    version.current += 1
    setFeed((current) => ({
      notifications: [],
      unreadCount: current.unreadCount,
    }))
    setMore(false)
    setLoading(true)
    refresh()
  }
  const setStatus = (value: '' | 'read' | 'unread') => {
    if (statusRef.current === value) return
    statusRef.current = value
    setStatusState(value)
    pagesLoaded.current = 1
    version.current += 1
    setFeed((current) => ({
      notifications: [],
      unreadCount: current.unreadCount,
    }))
    setMore(false)
    setLoading(true)
    refresh()
  }
  const setFilters = (
    nextCategory: NotificationCategory | '',
    nextStatus: '' | 'read' | 'unread'
  ) => {
    if (
      categoryRef.current === nextCategory &&
      statusRef.current === nextStatus
    )
      return
    categoryRef.current = nextCategory
    statusRef.current = nextStatus
    setCategoryState(nextCategory)
    setStatusState(nextStatus)
    pagesLoaded.current = 1
    version.current += 1
    setFeed((current) => ({
      notifications: [],
      unreadCount: current.unreadCount,
    }))
    setMore(false)
    setLoading(true)
    refresh()
  }
  const invalidate = useCallback(() => {
    version.current += 1
  }, [])
  useEffect(() => {
    setOwner(userId)
    categoryRef.current = ''
    setCategoryState('')
    statusRef.current = 'unread'
    setStatusState('unread')
    pagesLoaded.current = 1
    setFeed({ notifications: [], unreadCount: 0 })
    demoFeed.current = null
    setWorkspaceCounts(emptyNotificationWorkspaceCounts())
    setWorkspaceError('')
    setLoading(true)
    setError('')
    setRefreshing(false)
    setMore(false)
    mounted.current = Boolean(userId)
    if (!userId) return undefined
    const ended = () => {
      clearPopups()
      mounted.current = false
      invalidate()
      setOwner(undefined)
      setWorkspaceCounts(emptyNotificationWorkspaceCounts())
      setWorkspaceError('')
      setFeed({ notifications: [], unreadCount: 0 })
      setMore(false)
    }
    window.addEventListener('marketplace-session-ended', ended)
    refresh()
    const stop = connectMessagesRealtime(
      userId,
      () => {},
      recover,
      ended,
      (signal) => {
        if (
          signal &&
          typeof signal === 'object' &&
          (signal as Record<string, unknown>).preferencesChanged === true
        )
          preferenceRefresh()
        receive(signal, refresh)
      }
    )
    return () => {
      mounted.current = false
      invalidate()
      stop()
      window.removeEventListener('marketplace-session-ended', ended)
    }
  }, [
    userId,
    refresh,
    recover,
    invalidate,
    receive,
    clearPopups,
    preferenceRefresh,
  ])

  const markWorkspaceRead = useCallback(async (workspace: NotificationWorkspace) => {
    const actor = ownerRef.current
    if (!actor || !mounted.current || notificationDemoEnabledFor(actor)) return false
    try {
      await marketplaceRequest('/api/notifications', 'POST', { action: 'markWorkspaceRead', workspace })
      if (!mounted.current || ownerRef.current !== actor) return false
      await refresh()
      return mounted.current && ownerRef.current === actor
    } catch {
      if (mounted.current && ownerRef.current === actor)
        setWorkspaceError('Unable to mark this workspace read. Please retry.')
      return false
    }
  }, [refresh])

  async function markRead(item: NotificationItem) {
    if (notificationDemoEnabledFor(ownerRef.current)) {
      const source = demoFeed.current || createNotificationDemoFeed()
      demoFeed.current = {
        ...source,
        unreadCount: Math.max(0, source.unreadCount - Number(!item.read_at)),
        notifications: source.notifications.map((value) =>
          value.id === item.id && !value.read_at
            ? { ...value, read_at: new Date().toISOString() }
            : value
        ),
      }
      await refresh()
      return (
        demoFeed.current.notifications.find((value) => value.id === item.id) ||
        item
      )
    }
    const actor = ownerRef.current
    const known = feed.notifications.find((n) => n.id === item.id)
    let readItem = known?.read_at ? known : item
    if (!readItem.read_at) {
      const result = await marketplaceRequest<{ readAt: string }>(
        '/api/notifications',
        'POST',
        { id: item.id }
      )
      if (!mounted.current || ownerRef.current !== actor) return item
      readItem = { ...item, read_at: result.readAt }
      setFeed((current) => ({
        ...current,
        unreadCount: Math.max(
          0,
          current.unreadCount -
            Number(
              current.notifications.some((n) => n.id === item.id && !n.read_at)
            )
        ),
        notifications: current.notifications.map((n) =>
          n.id === item.id ? { ...n, read_at: result.readAt } : n
        ),
      }))
    }
    await refresh()
    return readItem
  }
  return {
    preferences,
    popups,
    markRead,
    markWorkspaceRead,
    workspaceCounts,
    workspaceError,
    owner,
    ownerRef,
    feed,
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
    setCategory,
    status,
    setStatus,
    setFilters,
    pagesLoaded,
    isDemo: notificationDemoEnabledFor(owner),
  }
}
export function NotificationsProvider({ children }: { children: ReactNode }) {
  const { seller } = useMarketplaceSession()
  const state = useNotificationState(seller?.id)
  return (
    <Context.Provider
      value={seller && state.owner === seller.id ? state : null}
    >
      {children}
      <NotificationPopups />
    </Context.Provider>
  )
}
