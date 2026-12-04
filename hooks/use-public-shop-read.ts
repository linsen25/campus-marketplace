import { useEffect, useRef, useState } from 'react'
import { useMarketplaceSession } from '@/components/listings/marketplace-session'

type CacheEntry<T> = { key: string; data: T; expiresAt: number }

const publicShopCache = new Map<string, CacheEntry<unknown>>()
let cacheActor = ''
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
  for (const [scope, entry] of publicShopCache) {
    if (entry.key.startsWith(prefix)) publicShopCache.delete(scope)
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('uu-public-shop-invalidated', { detail: { username } })
    )
  }
}

// Cache is bound to the verified viewer and the exact query. Keep same-scope
// content during revalidation, but never retain it on a failed authorized read.
export function usePublicShopRead<T>(
  key: string,
  load: (signal: AbortSignal) => Promise<T>,
  initial?: T
) {
  const actor = useMarketplaceSession().seller?.id ?? ''
  const initialActor = useRef(actor)
  if (!initialActor.current && actor) initialActor.current = actor
  const scope = JSON.stringify([actor, key])
  const allowedInitial = initialActor.current === actor ? initial : undefined
  const cached = actor && typeof window !== 'undefined' ? publicShopCache.get(scope) as CacheEntry<T> | undefined : undefined
  const [state, setState] = useState<{
    key: string
    data?: T
    error: string
    loading: boolean
  }>({
    key: scope,
    data: allowedInitial ?? cached?.data,
    error: '',
    loading: (allowedInitial ?? cached?.data) === undefined,
  })
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let active = true
    let version = 0
    let controller: AbortController | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    if (cacheActor !== actor) { publicShopCache.clear(); cacheActor = actor }
    const cached = actor ? publicShopCache.get(scope) as CacheEntry<T> | undefined : undefined
    const seeded = allowedInitial ?? cached?.data
    setState(previous => {
      if (previous.key === scope) {
        if (previous.data !== undefined && !previous.error) return previous
        return { key: scope, data: undefined, error: '', loading: true }
      }
      return { key: scope, data: seeded, error: '', loading: seeded === undefined }
    })
    // Initial SSR data is already authorized; never issue a cached read for an unknown viewer.
    if (!actor) return undefined
    const refresh = async () => {
      if (!active) return
      const current = ++version
      setState((previous) => ({
        key: scope,
        data: previous.key === scope ? previous.data : undefined,
        error: '',
        loading: (previous.key !== scope || previous.data === undefined),
      }))
      controller?.abort()
      controller = new AbortController()
      clearTimeout(timer)
      try {
        const data = await load(controller.signal)
        if (!active || current !== version || cacheActor !== actor) return
        const delay = refreshDelay(data)
        if (!publicShopCache.has(scope) && publicShopCache.size >= 100) {
          const oldest = publicShopCache.keys().next().value
          if (oldest !== undefined) publicShopCache.delete(oldest)
        }
        publicShopCache.set(scope, { key, data, expiresAt: Date.now() + delay })
        setState(previous => previous.key === scope && !previous.error && !previous.loading && JSON.stringify(previous.data) === JSON.stringify(data)
          ? previous : { key: scope, data, error: '', loading: false })
        timer = setTimeout(refresh, delay)
      } catch {
        if (active && current === version) {
          publicShopCache.delete(scope)
          setState({
            key: scope,
            data: undefined,
            error: 'Unable to load Shops. Please retry.',
            loading: false,
          })
        }
      }
    }
    if (cached && cached.expiresAt > Date.now() && !allowedInitial && retry === 0)
      timer = setTimeout(refresh, cached.expiresAt - Date.now())
    else void refresh()
    window.addEventListener('focus', refresh)
    const invalidate = (event: Event) => {
      const username = (event as CustomEvent<{ username?: string }>).detail
        ?.username
      if (username && key.startsWith(`${username}:`)) void refresh()
    }
    window.addEventListener('uu-public-shop-invalidated', invalidate)
    const signedOut = () => {
      active = false; version += 1; controller?.abort(); clearTimeout(timer)
      publicShopCache.clear(); cacheActor = ''
      setState({ key: scope, data: undefined, error: '', loading: false })
    }
    window.addEventListener('marketplace-session-signout-confirmed', signedOut)
    return () => {
      active = false
      version += 1
      controller?.abort()
      clearTimeout(timer)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('uu-public-shop-invalidated', invalidate)
      window.removeEventListener('marketplace-session-signout-confirmed', signedOut)
    }
    // The serialized key owns the request's inputs and lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, scope, actor, retry])
  return {
    ...state,
    ...(state.key !== scope ? { key: scope, data: allowedInitial ?? cached?.data, error: '', loading: (allowedInitial ?? cached?.data) === undefined } : {}),
    retry: () => setRetry((value) => value + 1),
  }
}
