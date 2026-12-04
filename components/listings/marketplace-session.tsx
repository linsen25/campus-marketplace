import { useRouter } from 'next/router'
import type { ReactNode } from 'react'
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useRef,
} from 'react'

import { marketplaceRequest } from '@/lib/listings-api'
import { marketplaceAuthEntry } from '@/lib/marketplace-auth'
import type { SellerSummary } from '@/types/listing'

type MarketplaceSession = {
  seller: SellerSummary | null
  loading: boolean
  error: string
  refresh: () => Promise<SellerSummary | null>
}

const initialSession: MarketplaceSession = {
  seller: null,
  loading: true,
  error: '',
  refresh: () => Promise.resolve(null),
}
const SessionContext = createContext(initialSession)

// Share the existing account session lookup with the navigation, rather than
// making a second auth request or inferring authentication from the route.
export function MarketplaceSessionProvider({
  children,
  expectedActorId = null,
}: {
  children: ReactNode
  expectedActorId?: string | null
}) {
  const { asPath } = useRouter()
  const [state, setState] = useState({ ...initialSession, path: asPath })
  const requestVersion = useRef(0)
  const activePath = useRef<string | null>(null)
  const activeLoad = useRef<((reset: boolean) => Promise<SellerSummary | null>) | null>(null)
  // The sign-out request's early cache-clearing signal is not proof of logout.
  // Hold the existing view for the closing animation only after verification.
  const verifiedSignOut = useRef(false)
  const denying = useRef(false)
  const locked = useRef<{ element: HTMLElement; visibility: string; inert: boolean } | null>(null)
  const conceal = useCallback(() => {
    if (locked.current) return
    const element = document.getElementById('__next')
    if (!element) return
    locked.current = { element, visibility: element.style.visibility, inert: element.inert }
    element.style.visibility = 'hidden'
    element.inert = true
  }, [])
  const reveal = useCallback(() => {
    const old = locked.current
    if (!old) return
    old.element.style.visibility = old.visibility
    old.element.inert = old.inert
    locked.current = null
  }, [])
  const deny = useCallback(() => {
    if (!expectedActorId || verifiedSignOut.current || denying.current) return
    denying.current = true
    conceal()
    window.location.replace(marketplaceAuthEntry(asPath))
  }, [asPath, expectedActorId, conceal])
  const load = useCallback(async (reset: boolean) => {
    if (activePath.current !== asPath || verifiedSignOut.current)
      throw new Error('Account session changed. Please retry.')
    const version = ++requestVersion.current
    if (reset) setState(previous =>
      expectedActorId && previous.seller?.id === expectedActorId && !previous.loading && !previous.error
        ? { ...previous, path: asPath }
        : { ...initialSession, path: asPath }
    )
    const current = () =>
      activePath.current === asPath &&
      !verifiedSignOut.current &&
      version === requestVersion.current
    try {
      const data = await marketplaceRequest<{ seller: SellerSummary | null }>(
        '/api/auth/session',
        'GET'
      )
      if (!current()) throw new Error('Account session changed. Please retry.')
      if (expectedActorId && data.seller?.id !== expectedActorId) {
        deny()
        throw new Error('Account session changed. Please sign in again.')
      }
      reveal()
      setState({
        ...initialSession,
        seller: data.seller,
        loading: false,
        path: asPath,
      })
      return data.seller
    } catch (error) {
      if (current() && expectedActorId) deny()
      if (reset && current())
        setState({
          ...initialSession,
          loading: false,
          error: 'Unable to load your account. Please refresh to try again.',
          path: asPath,
        })
      throw error
    }
  }, [asPath, expectedActorId, deny, reveal])
  // Consumers use refresh as an effect dependency. Keep it stable across same-actor navigation.
  const refresh = useCallback(() => {
    const current = activeLoad.current
    return current ? current(false) : Promise.reject(new Error('Account session changed. Please retry.'))
  }, [])
  useEffect(() => {
    activePath.current = asPath
    activeLoad.current = load
    denying.current = false
    const reload = () => { void load(true).catch(() => {}) }
    const verified = () => {
      verifiedSignOut.current = true
      requestVersion.current += 1
    }
    const covered = () => {
      if (!verifiedSignOut.current) return
      requestVersion.current += 1
      verifiedSignOut.current = false
      setState({ ...initialSession, loading: false, path: asPath })
    }
    const storage = (event: StorageEvent) => {
      if (event.key !== 'marketplace-session-signout-confirmed' || !event.newValue || verifiedSignOut.current) return
      // Cookies may already have changed again in another tab. Re-read rather
      // than treating an older storage notification as the current identity.
      if (expectedActorId) conceal()
      void load(!expectedActorId).catch(() => {})
    }
    const hide = (event: PageTransitionEvent) => {
      if (expectedActorId && event.persisted) {
        requestVersion.current += 1
        conceal()
      }
    }
    const show = (event: PageTransitionEvent) => {
      if (expectedActorId && event.persisted && !verifiedSignOut.current)
        void load(false).catch(() => {})
    }
    const visibility = () => {
      if (expectedActorId && document.visibilityState === 'visible' && !verifiedSignOut.current)
        void load(false).catch(() => {})
    }
    window.addEventListener('pagehide', hide)
    window.addEventListener('pageshow', show)
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('marketplace-session-signout-confirmed', verified)
    window.addEventListener('marketplace-session-signout-covered', covered)
    window.addEventListener('storage', storage)
    if (!verifiedSignOut.current) reload()
    return () => {
      activePath.current = null
      activeLoad.current = null
      requestVersion.current += 1
      window.removeEventListener('marketplace-session-signout-confirmed', verified)
      window.removeEventListener('marketplace-session-signout-covered', covered)
      window.removeEventListener('storage', storage)
      window.removeEventListener('pagehide', hide)
      window.removeEventListener('pageshow', show)
      document.removeEventListener('visibilitychange', visibility)
      reveal()
    }
  }, [asPath, expectedActorId, load, conceal, reveal])
  const sameVerifiedActor = Boolean(expectedActorId && state.seller?.id === expectedActorId && !state.loading && !state.error)
  const pathMatchesActor = state.path === asPath && (!expectedActorId || !state.seller || state.seller.id === expectedActorId)
  const session = sameVerifiedActor || pathMatchesActor ? state : initialSession
  return (
    <SessionContext.Provider value={{ ...session, refresh }}>
      {children}
    </SessionContext.Provider>
  )
}

export function useMarketplaceSession() {
  return useContext(SessionContext)
}
