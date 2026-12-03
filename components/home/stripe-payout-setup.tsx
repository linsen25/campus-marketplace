import { useCallback, useEffect, useRef, useState } from 'react'
import { loadConnectAndInitialize } from '@stripe/connect-js/pure'
import { CheckCircle2, Clock, ShieldCheck } from 'lucide-react'
import MultiStepForm from '@/components/multi-step-form'
import ShiningButton from '@/components/animata/button/shining-button'
import { Skeleton } from '@/components/ui/skeleton'
import { marketplaceRequest } from '@/lib/listings-api'
import { stripeClientAvailable } from '@/lib/stripe-client'
import type { FinancialCapabilities } from '@/types/financial-capabilities'
import css from './financial-settings.module.css'

type Instance = ReturnType<typeof loadConnectAndInitialize>
type Session = { clientSecret: string; publishableKey: string }
type Result = {
  payoutStatus: 'unset' | 'ready' | 'under_review' | 'action_required'
  capabilities: FinancialCapabilities
}
// Reuse only within one UU identity. Secrets are requested fresh by Stripe,
// never cached in localStorage or put into the URL.
let active: { user: string; instance: Instance; invalid: boolean } | null = null
function invalidate() {
  const old = active
  active = null
  if (old) {
    old.invalid = true
    try { void Promise.resolve(old.instance.logout()).catch(() => {}) } catch { /* old scope is still invalidated */ }
  }
}
function getInstance(user: string) {
  if (active?.user === user && !active.invalid) return active.instance
  invalidate()
  const key = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || ''
  if (!stripeClientAvailable()) throw new Error('Secure setup unavailable')
  const scope = { user, invalid: false, instance: null as unknown as Instance }
  const instance = loadConnectAndInitialize({
    publishableKey: key,
    fetchClientSecret: async () => {
      await Promise.resolve()
      if (scope.invalid || active !== scope) throw new Error('Session changed')
      const response = await marketplaceRequest<Session>('/api/stripe/payout-session', 'POST', { expectedUserId: user })
      if (scope.invalid || active !== scope || response.publishableKey !== key ||
          typeof response.clientSecret !== 'string' || !response.clientSecret)
        throw new Error('Secure setup unavailable')
      return response.clientSecret
    },
    appearance: {
      overlays: 'dialog',
      variables: {
        colorPrimary: '#7c3aed', colorBackground: '#ffffff', colorText: '#18181b',
        colorSecondaryText: '#52525b', colorBorder: '#d4d4d8', colorDanger: '#b91c1c',
        formBackgroundColor: '#ffffff', formHighlightColorBorder: '#18181b',
        formAccentColor: '#18181b', formBorderRadius: '999px', buttonBorderRadius: '999px',
        buttonPrimaryColorBackground: '#7c3aed', buttonPrimaryColorBorder: '#7c3aed',
        buttonPrimaryColorText: '#ffffff', buttonSecondaryColorBackground: '#ffffff',
        buttonSecondaryColorBorder: '#d4d4d8', buttonSecondaryColorText: '#18181b',
        buttonPaddingY: '12px', buttonPaddingX: '22px',
        overlayZIndex: 10002,
        borderRadius: '16px', inputFieldPaddingY: '12px', inputFieldPaddingX: '16px',
      },
    },
  })
  scope.instance = instance
  active = scope
  return instance
}
// The marketplace already emits this event on sign-out, including across tabs.
if (typeof window !== 'undefined') {
  window.addEventListener('marketplace-session-ended', invalidate)
  window.addEventListener('storage', (event) => {
    if (event.key === 'marketplace-session-ended') invalidate()
  })
}
export function clearPayoutInstance(user?: string | null) {
  if (active && active.user !== user) invalidate()
}

export function StripePayoutSetup({ user, manage, onClose, onStatus }: {
  user: string
  manage: boolean
  onClose: () => void
  onStatus: (status?: Result['payoutStatus']) => Promise<void>
}) {
  const host = useRef<HTMLDivElement>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [result, setResult] = useState<Result | null>(null)
  const [checking, setChecking] = useState(false)
  const [hosted, setHosted] = useState(false)
  const alive = useRef(true)
  const locked = useRef(false)
  const hostedOpened = useRef(false)
  const generation = useRef(0)
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false; generation.current++ }
  }, [])
  // Only expose verified result data returned by the server, never onExit alone.
  const check = useCallback(async () => {
    if (locked.current) return
    locked.current = true
    const token = generation.current
    setChecking(true)
    setError('')
    try {
      const response = await marketplaceRequest<Result>('/api/stripe/reconcile', 'POST', { kind: 'payout_account', expectedUserId: user })
      if (!alive.current || token !== generation.current) return
      if (!response.capabilities?.payoutAccount ||
          !['unset', 'ready', 'under_review', 'action_required'].includes(response.payoutStatus) ||
          (response.payoutStatus === 'ready') !== (response.capabilities?.payoutAccount?.status === 'ready'))
        throw new Error('Invalid payout status')
      setResult(response)
      await onStatus(response.payoutStatus)
    } catch {
      if (alive.current && token === generation.current)
        setError('Unable to check payout status. Please try again.')
    } finally {
      locked.current = false
      if (alive.current && token === generation.current) setChecking(false)
    }
  }, [user, onStatus])
  useEffect(() => {
    const focus = () => { if (hostedOpened.current) void check() }
    window.addEventListener('focus', focus)
    return () => window.removeEventListener('focus', focus)
  }, [check])
  const checkRef = useRef(check)
  checkRef.current = check
  useEffect(() => {
    if (result || !host.current) return undefined
    const container = host.current
    let live = true
    let timer: number | undefined
    const finished = () => {
      if (timer !== undefined) window.clearTimeout(timer)
      if (live) setLoading(false)
    }
    const failed = () => {
      if (!live) return
      finished()
      setError('Unable to load the secure Stripe form. Retry or continue on Stripe.')
    }
    setLoading(true)
    setError('')
    try {
      const instance = getInstance(user)
      const component = manage ? instance.create('account-management') : (() => {
        const onboarding = instance.create('account-onboarding')
        onboarding.setOnExit(() => { if (live) void checkRef.current() })
        return onboarding
      })()
      component.setCollectionOptions({ fields: 'currently_due', futureRequirements: 'omit' })
      component.setOnLoaderStart(finished)
      component.setOnLoadError(failed)
      timer = window.setTimeout(failed, 25000)
      container.appendChild(component)
    } catch { failed() }
    return () => {
      live = false
      if (timer !== undefined) window.clearTimeout(timer)
      container.replaceChildren()
    }
  }, [user, retry, result, manage])
  const openHosted = async () => {
    if (locked.current) return
    // Open synchronously in the user's click; never navigate the UU tab.
    const popup = window.open('about:blank', '_blank')
    if (!popup) { setError('Allow popups for UU, then try again.'); return }
    popup.opener = null
    locked.current = true
    const token = generation.current
    setHosted(true)
    setError('')
    try {
      const response = await marketplaceRequest<{ url: string }>('/api/stripe/payout-hosted-fallback', 'POST', { expectedUserId: user })
      const url = new URL(response.url)
      if (!alive.current || token !== generation.current || popup.closed ||
          url.protocol !== 'https:' || url.hostname !== 'connect.stripe.com' ||
          url.username || url.password || url.port) throw new Error('Invalid link')
      popup.location.replace(url.href)
      hostedOpened.current = true
    } catch {
      popup.close()
      if (alive.current && token === generation.current)
        setError('Unable to open Stripe. Please try again.')
    } finally {
      locked.current = false
      if (alive.current && token === generation.current) setHosted(false)
    }
  }
  const restart = () => {
    setError('')
    setResult(null)
    setLoading(true)
    setRetry((value) => value + 1)
  }
  const payout = result?.capabilities.payoutAccount
  const ready = result?.payoutStatus === 'ready' && payout?.status === 'ready'
  const review = result?.payoutStatus === 'under_review'
  const buttonBusy = hosted || checking
  const statusContent = (
    <div className={css.stripeResult}>
      {ready ? <CheckCircle2 size={48} aria-hidden="true" /> : review ? <Clock size={48} aria-hidden="true" /> : <ShieldCheck size={48} aria-hidden="true" />}
      <h3>{ready ? 'Your payout account is ready' : review ? 'Verification in progress' : 'Setup is not complete'}</h3>
      <p>{ready ? 'Your Stripe payout account has been confirmed.' : review ? 'Stripe is reviewing your information. You can continue using UU.' : 'Stripe has not confirmed your payout account. Continue setup here or securely complete additional requirements on Stripe.'}</p>
      {ready && payout?.last4 && <p className={css.stripeResultSummary}>{payout.institution || 'Bank account'} •••• {payout.last4}</p>}
      {error && <p role="alert" className={css.stripeSetupError}>{error}</p>}
      <div className={css.stripeWizardActions}>
        {!ready && <ShiningButton variant="outline" size="compact" showArrow={false} disabled={buttonBusy} onClick={onClose}>Later</ShiningButton>}
        {ready ? <ShiningButton variant="purple" size="compact" showArrow={false} onClick={onClose}>Done</ShiningButton> : <ShiningButton variant="purple" size="compact" showArrow={false} loading={checking} disabled={buttonBusy} onClick={() => void check()}>Check status</ShiningButton>}
      </div>
      {!ready && !review && <div className={css.stripeWizardActions}>
        <ShiningButton variant="outline" size="compact" showArrow={false} disabled={buttonBusy} onClick={restart}>Continue setup</ShiningButton>
        <ShiningButton variant="purple" size="compact" showArrow={false} loading={hosted} disabled={buttonBusy} onClick={() => void openHosted()}>Continue on Stripe</ShiningButton>
      </div>}
    </div>
  )
  const setupContent = (
    <div className={css.stripeSetupContent}>
      <p className={css.stripePrivacy}><ShieldCheck size={18} aria-hidden="true" /><span>Banking and identity details entered in Stripe are submitted directly to Stripe, our third-party payment provider. UU does not collect or store full bank details or identity documents. UU receives limited account and payment information needed to manage transactions. <a href="https://stripe.com/privacy" target="_blank" rel="noreferrer">Stripe privacy policy</a>.</span></p>
      <p className={css.stripeBankHint}>Find Canadian bank numbers in your banking app under Direct Deposit or Void Cheque. Stripe may ask for additional verification.</p>
      {loading && <div className={css.stripePayoutLoading} role="status"><span>Loading secure Stripe setup…</span><Skeleton /><Skeleton /><Skeleton /></div>}
      <div ref={host} className={css.stripeConnectHost} aria-label="Secure Stripe payout form" />
      {error && <p role="alert" className={css.stripeSetupError}>{error}</p>}
      <div className={css.stripeWizardActions}>
        <ShiningButton variant="outline" size="compact" showArrow={false} disabled={buttonBusy} onClick={onClose}>Exit</ShiningButton>
        <ShiningButton variant="purple" size="compact" showArrow={false} loading={checking} disabled={buttonBusy} onClick={() => void check()}>Check status</ShiningButton>
      </div>
      {error && <div className={css.stripeWizardActions}>
        <ShiningButton variant="outline" size="compact" showArrow={false} disabled={buttonBusy} onClick={restart}>Retry setup</ShiningButton>
        <ShiningButton variant="purple" size="compact" showArrow={false} loading={hosted} disabled={buttonBusy} onClick={() => void openHosted()}>Continue on Stripe</ShiningButton>
      </div>}
    </div>
  )
  return <div data-stripe-setup-wizard="payout"><MultiStepForm controlledStep={result ? 1 : 0} hideFooter naturalHeight progressLabel="Payout setup progress" steps={[
    { title: manage ? 'Manage payouts' : 'Set up payouts', description: 'Receive eligible sales proceeds in your bank account.', content: setupContent },
    { title: 'Payout status', description: 'Confirmed by Stripe and UU.', content: statusContent },
  ]} onContinue={async () => false} publishAction={null} /></div>
}
