import { useEffect, useState } from 'react'

type CacheEntry<T> = { data: T; expiresAt: number }

const publicShopCache = new Map<string, CacheEntry<unknown>>()
const defaultRefreshMs = 30000

function refreshDelay(data: unknown) {
  const value = Number(
    (data as { refreshAfterMs?: number })?.refreshAfterMs ?? defaultRefreshMs
  )
  return Math.max(100, Math.min(defaultRefreshMs, value))
}

/** Allows an owner update to expire only the affected public Shop projection. */
export function invalidatePublicShopRead(username: string) {
  const prefix = `${username}:`
  for (const key of Array.from(publicShopCache.keys())) {
    if (key.startsWith(prefix)) publicShopCache.delete(key)
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('uu-public-shop-invalidated', { detail: { username } })
    )
  }
}

// Cache is keyed by canonical username and page. It never substitutes one Shop
// for another; a stale view remains visible only while its own projection is
// revalidated in the background.
export function usePublicShopRead<T>(
  key: string,
  load: (signal: AbortSignal) => Promise<T>,
  initial?: T
) {
  const cached = publicShopCache.get(key) as CacheEntry<T> | undefined
  const [state, setState] = useState<{
    key: string
    data?: T
    error: string
    loading: boolean
  }>({
    key,
    data: initial ?? cached?.data,
    error: '',
    loading: !(initial ?? cached?.data),
  })
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let active = true
    let version = 0
    let controller: AbortController | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const cached = publicShopCache.get(key) as CacheEntry<T> | undefined
    const seeded = initial ?? cached?.data
    setState({ key, data: seeded, error: '', loading: !seeded })
    const refresh = async () => {
      const current = ++version
      setState((previous) => ({
        key,
        data: previous.key === key ? previous.data ?? seeded : seeded,
        error: '',
        loading: !(previous.key === key ? previous.data ?? seeded : seeded),
      }))
      controller?.abort()
      controller = new AbortController()
      clearTimeout(timer)
      try {
        const data = await load(controller.signal)
        if (!active || current !== version) return
        const delay = refreshDelay(data)
        publicShopCache.set(key, { data, expiresAt: Date.now() + delay })
        setState({ key, data, error: '', loading: false })
        timer = setTimeout(refresh, delay)
      } catch {
        if (active && current === version)
          setState({
            key,
            data: undefined,
            error: 'Unable to load Shops. Please retry.',
            loading: false,
          })
      }
    }
    refresh()
    window.addEventListener('focus', refresh)
    const invalidate = (event: Event) => {
      const username = (event as CustomEvent<{ username?: string }>).detail
        ?.username
      if (username && key.startsWith(`${username}:`)) void refresh()
    }
    window.addEventListener('uu-public-shop-invalidated', invalidate)
    return () => {
      active = false
      version += 1
      controller?.abort()
      clearTimeout(timer)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('uu-public-shop-invalidated', invalidate)
    }
    // The serialized key owns the request's inputs and lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, retry])
  return {
    ...state,
    ...(state.key !== key ? { data: undefined, error: '', loading: true } : {}),
    retry: () => setRetry((value) => value + 1),
  }
}
