// Native showModal() dialogs own keyboard/backdrop interaction and focus trapping.
import {
  AnimatePresence,
  motion,
  useIsPresent,
  useReducedMotion,
} from 'motion/react'
import { useRouter } from 'next/router'
import type { KeyboardEvent, ReactNode, SyntheticEvent } from 'react'
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'

import { AuthSuccessReveal } from '@/components/auth/auth-success-reveal'
import { useMarketplaceSession } from '@/components/listings/marketplace-session'
import { AuthSignupCard } from '@/components/velora/auth-signup-card'
import styles from '@/components/velora/auth-signup-card.module.css'
import { waitForMarketReady } from '@/hooks/use-market-ready'
import {
  marketplaceAuthDestination,
  safeMarketplaceNext,
} from '@/lib/marketplace-auth'
import { getScrollLockPadding } from '@/utils/browser'

type AuthMode = 'signin' | 'signup'
type AuthRequest = {
  mode?: AuthMode
  intent?: 'contact-seller' | 'contact-shop' | 'report-shop' | 'join' | 'login' | 'navigate'
  next?: string
  onDismiss?: () => void
}
type AuthIntent = Pick<AuthRequest, 'onDismiss'> &
  Required<Omit<AuthRequest, 'onDismiss'>>
const AuthContext = createContext<{
  openAuth: (request?: AuthRequest) => void
}>({
  openAuth: () => {},
})

function AuthRouteEntry() {
  const router = useRouter()
  const { openAuth } = useAuthModal()
  const handled = useRef<string | null>(null)
  const auth = Array.isArray(router.query.auth)
    ? router.query.auth[0]
    : router.query.auth
  useEffect(() => {
    if (!router.isReady || auth !== 'signin') {
      if (auth !== 'signin') handled.current = null
      return
    }
    const next = safeMarketplaceNext(router.query.next)
    const key = `${router.pathname}:${next}`
    if (handled.current === key) return
    handled.current = key
    openAuth({ mode: 'signin', intent: 'navigate', next })
    const query = { ...router.query }
    delete query.auth
    delete query.next
    router
      .replace({ pathname: router.pathname, query }, undefined, {
        shallow: true,
      })
      .catch(() => {})
  }, [
    auth,
    openAuth,
    router,
    router.isReady,
    router.pathname,
    router.query.next,
  ])
  return null
}

function AuthDialog({
  initialMode,
  onClose,
  onAuthenticated,
  navigationError,
}: {
  initialMode: AuthMode
  onClose: () => void
  onAuthenticated: (mode: 'recovery' | 'signin' | 'signup') => Promise<void>
  navigationError: string
}) {
  const present = useIsPresent()
  const reduced = useReducedMotion()
  const fadeDuration = present ? 0.22 : 0.16
  const ref = useRef<HTMLDialogElement>(null)
  const [isScrolling, setIsScrolling] = useState(false)
  const scrollTimer = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => {
    if (!present) setIsScrolling(false)
    return () => clearTimeout(scrollTimer.current)
  }, [present])
  useLayoutEffect(() => {
    const trigger = document.activeElement as HTMLElement | null
    const body = document.body
    const html = document.documentElement
    const x = window.scrollX
    const y = window.scrollY
    const dialog = ref.current
    const previous = {
      body: body.style.overflow,
      html: html.style.overflow,
      padding: body.style.paddingRight,
      behavior: html.style.scrollBehavior,
      background: html.style.backgroundColor,
    }
    const gutter = getScrollLockPadding()
    body.style.paddingRight = `${
      parseFloat(getComputedStyle(body).paddingRight) + gutter
    }px`
    body.style.overflow = 'hidden'
    html.style.overflow = 'hidden'
    html.style.scrollBehavior = 'auto'
    // `scrollbar-gutter: stable` deliberately preserves the root scrollbar
    // slot. Native dialog backdrops do not paint that slot in every browser,
    // so give it the same surface as the auth backdrop while locked.
    html.style.backgroundColor = '#0c0912'
    dialog?.showModal()
    dialog
      ?.querySelector<HTMLInputElement>('input')
      ?.focus({ preventScroll: true })
    window.scrollTo({ left: x, top: y, behavior: 'auto' })
    return () => {
      // Close explicitly before removal so native automatic focus restoration
      // cannot scroll the page after our own restoration has already run.
      dialog?.close()
      body.style.overflow = previous.body
      html.style.overflow = previous.html
      body.style.paddingRight = previous.padding
      html.style.backgroundColor = previous.background
      window.scrollTo({ left: x, top: y, behavior: 'auto' })
      if (trigger?.isConnected) trigger.focus({ preventScroll: true })
      html.style.scrollBehavior = previous.behavior
    }
  }, [])
  return createPortal(
    <div className={styles.overlay}>
      <motion.dialog
        ref={ref}
        className={styles.dialog}
        data-exiting={present ? undefined : ''}
        data-scrolling={isScrolling ? '' : undefined}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{
          duration: reduced ? 0 : fadeDuration,
          ease: 'easeOut',
        }}
        aria-labelledby="auth-title"
        onScroll={() => {
          if (!present) return
          setIsScrolling(true)
          clearTimeout(scrollTimer.current)
          scrollTimer.current = setTimeout(() => setIsScrolling(false), 600)
        }}
        onCancel={(event: SyntheticEvent<HTMLDialogElement>) => {
          event.preventDefault()
          event.stopPropagation()

          onClose()
        }}
        onKeyDown={(event: KeyboardEvent<HTMLDialogElement>) => {
          if ((event.target as HTMLElement).closest('dialog') !== ref.current)
            return
          // Keep a listing dialog underneath from handling auth's keys.
          event.stopPropagation()
          if (event.key === 'Tab') {
            const controls = Array.from(
              ref.current?.querySelectorAll<HTMLElement>(
                'button:not(:disabled), input:not(:disabled), [tabindex="0"]'
              ) || []
            ).filter((element) => element.getClientRects().length > 0)
            const first = controls[0]
            const last = controls[controls.length - 1]
            if (event.shiftKey && document.activeElement === first) {
              event.preventDefault()
              last?.focus()
            } else if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault()
              first?.focus()
            }
          }
          if (event.key === 'Escape') {
            event.preventDefault()
            onClose()
          }
        }}
      >
        <AuthSignupCard
          initialMode={initialMode}
          initialError={navigationError}
          onClose={onClose}
          onAuthenticated={onAuthenticated}
        />
      </motion.dialog>
    </div>,
    document.body
  )
}

export function AuthModalProvider({ children }: { children: ReactNode }) {
  const router = useRouter()
  const { refresh } = useMarketplaceSession()
  const [intent, setIntent] = useState<AuthIntent | null>(null)
  const sessionId = useRef(0)
  const [navigationError, setNavigationError] = useState('')
  const [success, setSuccess] = useState<{
    request: AuthIntent
    username: string | undefined
    usernameReady: boolean
    preparation: Promise<void>
    startedAt: number
    attempt: number
    complete: () => void
  } | null>(null)
  const pendingIntent = useRef<AuthIntent | null>(null)
  const afterDismiss = useRef<(() => void) | undefined>()
  function openAuth(request: AuthRequest = {}) {
    if (success) return
    sessionId.current += 1
    setNavigationError('')
    router.prefetch('/listings').catch(() => {})
    // An explicit auth entry opens in place; a session snapshot must not turn
    // it into an early redirect or execute an unauthenticated continuation.
    const next: AuthIntent = {
      mode: request.mode || 'signin',
      intent: request.intent || 'navigate',
      next: safeMarketplaceNext(request.next || '/listings'),
      onDismiss: request.onDismiss,
    }
    pendingIntent.current = next
    setIntent(next)
  }
  const close = () => {
    if (success) return
    if (!pendingIntent.current) return
    afterDismiss.current = pendingIntent.current?.onDismiss
    pendingIntent.current = null
    setIntent(null)
  }
  async function authenticated(
    request: AuthIntent,
    mode: 'recovery' | 'signin' | 'signup'
  ) {
    // A request completing after dismissal must not resurrect an old intent.
    const next = pendingIntent.current
    if (next !== request) return
    const resumeInPlace =
      next.intent === 'contact-seller' || next.intent === 'contact-shop' || next.intent === 'report-shop'
    if (resumeInPlace || mode === 'recovery') {
      await refresh()
      if (pendingIntent.current !== request) return
      pendingIntent.current = null
      setIntent(null)
      if (!resumeInPlace)
        await router.push(marketplaceAuthDestination(next.next))
      return
    }
    await new Promise<void>((resolve) => {
      setNavigationError('')
      setIntent(null)
      pendingIntent.current = null
      const startedAt = performance.now()
      const preparation = prepareDestination(next)
      setSuccess({
        request: next,
        username: undefined,
        usernameReady: false,
        preparation,
        startedAt,
        attempt: 0,
        complete: resolve,
      })
    })
  }
  function prepareDestination(request: AuthIntent): Promise<void> {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort()
        reject(new Error('Market preparation timed out.'))
      }, 30000)
    })
    const destination = (async () => {
      // Resolve the cookie-backed account before navigating. A profile/session
      // failure belongs to the signed-in transition, never a second login attempt.
      const seller = await refresh()
      if (!seller) throw new Error('Authenticated account is unavailable.')
      if (controller.signal.aborted) return
      setSuccess((current) =>
        current?.request === request
          ? { ...current, username: seller.displayName, usernameReady: true }
          : current
      )
      const target = marketplaceAuthDestination(request.next)
      const pathname = target.split('?')[0]
      const navigated = await router.push(target)
      if (!navigated || window.location.pathname !== pathname)
        throw new Error('Navigation cancelled.')
      if (target === '/listings') await waitForMarketReady(controller.signal)
    })()
    const preparation = Promise.race([destination, timeout]).finally(() => {
      clearTimeout(timer)
      controller.abort()
    })
    // Attach immediately, before the transition's effect subscribes.
    preparation.catch(() => {})
    return preparation
  }
  const onAuthenticated = async (mode: 'recovery' | 'signin' | 'signup') => {
    if (intent) await authenticated(intent, mode)
  }
  return (
    <AuthContext.Provider value={{ openAuth }}>
      <AuthRouteEntry />
      {children}
      {!success && (
        <AnimatePresence
          onExitComplete={() => {
            const reset = afterDismiss.current
            afterDismiss.current = undefined
            reset?.()
          }}
        >
          {intent && (
            <AuthDialog
              key={`auth-modal-${sessionId.current}`}
              initialMode={intent.mode}
              navigationError={navigationError}
              onClose={close}
              onAuthenticated={onAuthenticated}
            />
          )}
        </AnimatePresence>
      )}
      {success && (
        <AuthSuccessReveal
          key={success.attempt}
          username={success.username}
          usernameReady={success.usernameReady}
          preparation={success.preparation}
          startedAt={success.startedAt}
          onRetry={() =>
            setSuccess({
              ...success,
              preparation: prepareDestination(success.request),
              startedAt: performance.now(),
              attempt: success.attempt + 1,
            })
          }
          onComplete={() => {
            success.complete()
            setSuccess(null)
          }}
        />
      )}
    </AuthContext.Provider>
  )
}

export function useAuthModal() {
  return useContext(AuthContext)
}
