import { AnimatePresence } from 'framer-motion'
import {
  CalendarDays,
  ChevronDown,
  CircleHelp,
  CreditCard,
  Globe,
  UserRound,
} from 'lucide-react'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { FadingDialog } from '@/components/ui/fading-dialog'
import { DialogActions } from '@/components/ui/dialog-actions'
import sortStyles from '@/components/filter-interaction.module.css'
import ShiningButton from '@/components/animata/button/shining-button'
import { Skeleton } from '@/components/ui/skeleton'
import { useFinancialCapabilities } from '@/hooks/use-financial-capabilities'
import { marketplaceRequest } from '@/lib/listings-api'

import financialStyles from './financial-settings.module.css'
import styles from './profile.module.css'
import { ProfileStatus } from './profile-status'
import type { ProfileStatusTone } from './profile-status'
import { StripeCardSetup, stripeSetupAvailable } from './stripe-card-setup'
import { StripePayoutSetup, clearPayoutInstance } from './stripe-payout-setup'
import MultiStepForm from '@/components/multi-step-form'
import type { FinancialCapabilities } from '@/types/financial-capabilities'

const labels = {
  unset: 'Unset',
  set: 'Set',
  ready: 'Ready',
  needs_attention: 'Needs attention',
}

type Capability = 'payment_method' | 'payout_account'
type SetupAction = { pending?: boolean; error?: string; onStart: () => unknown }
type InteracSettings = { receivingEmail: string | null; verified: boolean }

function capabilityTitle(capability: Capability) {
  return capability === 'payment_method'
    ? 'Stripe payment method'
    : 'Stripe payouts'
}

function capabilityDescription(capability: Capability) {
  return capability === 'payment_method'
    ? 'For secure UU purchases'
    : 'For receiving eligible seller payouts'
}

function capabilityState(
  status: keyof typeof labels | undefined,
  failed: boolean
) {
  if (failed)
    return {
      label: 'Unable to load',
      tone: 'error' as ProfileStatusTone,
    }
  if (status === 'set' || status === 'ready')
    return { label: 'Configured', tone: 'success' as ProfileStatusTone }
  if (status === 'needs_attention')
    return {
      label: 'Action required',
      tone: 'warning' as ProfileStatusTone,
    }
  return { label: 'Not set up', tone: 'warning' as ProfileStatusTone }
}

function CapabilityAction({
  configured,
  failed,
  pending,
  onClick,
  label,
}: {
  configured: boolean
  failed: boolean
  pending?: boolean
  onClick: () => unknown
  label?: string
}) {
  return (
    <span className={financialStyles.setupAction}>
      <ShiningButton
        variant="purple"
        size="compact"
        showArrow={false}
        disabled={pending}
        loading={pending}
        onClick={() => void onClick()}
      >
        {failed ? 'Retry' : label || (configured ? 'Manage' : 'Set up')}
      </ShiningButton>
    </span>
  )
}

export function FinancialCapabilitySection({
  capability,
  status,
  summary,
  action,
  showAction = true,
  payoutDetail,
}: {
  capability: Capability
  status: keyof typeof labels
  summary?: string
  action: SetupAction
  showAction?: boolean
  payoutDetail?: 'unset' | 'ready' | 'under_review' | 'action_required'
}) {
  const ready = status === 'set' || status === 'ready'
  const attention = status === 'needs_attention'
  const failed = Boolean(action.error)
  const title = capabilityTitle(capability)
  const state = capabilityState(status, failed)
  const reviewing = !failed && capability === 'payout_account' && attention && payoutDetail === 'under_review'
  const handleStart = () => action.onStart()
  return (
    <section
      className={financialStyles.setupSection}
      aria-label={title}
      data-financial-capability={capability}
    >
      <div className={financialStyles.serviceIcon} aria-hidden="true">
        {capability === 'payment_method' ? (
          <img
            className={financialStyles.brandIllustration}
            src="/static/images/create-product/shop-payment-stripe.png"
            alt=""
            width={40}
            height={40}
          />
        ) : (
          <img
            className={financialStyles.brandIllustration}
            src="/static/images/create-product/shop-payment-stripe.png"
            alt=""
            width={40}
            height={40}
          />
        )}
      </div>
      <div className={financialStyles.sectionHeading}>
        <h4>{title}</h4>
        <p className={financialStyles.serviceDescription}>
          {capabilityDescription(capability)}
        </p>
        {summary && <p className={financialStyles.summary}>{summary}</p>}
        <ProfileStatus tone={state.tone} alert={failed}>
          {reviewing ? 'Under review' : state.label}
        </ProfileStatus>
      </div>
      {showAction && (
        <CapabilityAction
          configured={ready && !attention}
          failed={failed}
          pending={action.pending}
          onClick={handleStart}
          label={reviewing ? 'Check status' : undefined}
        />
      )}
    </section>
  )
}

export function InteracReceivingEmail({
  userId,
  settings,
  onManage,
  dialogOnly = false,
  onDialogClose,
}: {
  userId?: string | null
  settings: boolean
  onManage?: () => void
  dialogOnly?: boolean
  onDialogClose?: () => void
}) {
  const [data, setData] = useState<InteracSettings | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const titleId = useId()
  const descriptionId = useId()
  const inputId = useId()
  const errorId = useId()
  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const result = await marketplaceRequest<InteracSettings>(
        '/api/interac/settings',
        'GET'
      )
      setData({
        receivingEmail: result.receivingEmail || null,
        verified: result.verified === true,
      })
    } catch {
      setData(null)
      setError('Unable to load e-Transfer settings.')
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => {
    if (!userId) return undefined
    let active = true
    void load().then(() => {
      if (!active) return
    })
    return () => {
      active = false
    }
  }, [load, userId])
  useEffect(() => {
    setOpen(false)
    setDraft('')
  }, [userId])
  useEffect(() => {
    if (dialogOnly && !loading && data && !error) {
      setDraft(data.receivingEmail || '')
      setOpen(true)
    }
  }, [dialogOnly, loading, data, error])
  const closeDialog = () => { setOpen(false); onDialogClose?.() }
  const configured = Boolean(data?.receivingEmail)
  const openDialog = () => {
    setDraft(data?.receivingEmail || '')
    setError('')
    setOpen(true)
  }
  const save = async () => {
    if (saving) return
    setSaving(true)
    setError('')
    try {
      const result = await marketplaceRequest<InteracSettings>(
        '/api/interac/settings',
        'PUT',
        { receivingEmail: draft }
      )
      setData({
        receivingEmail: result.receivingEmail || null,
        verified: result.verified === true,
      })
      closeDialog()
      window.dispatchEvent(new Event('marketplace-financial-changed'))
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : 'Unable to save e-Transfer settings.'
      )
    } finally {
      setSaving(false)
    }
  }
  let status: { label: string; tone: ProfileStatusTone } = {
    label: 'Not set up',
    tone: 'warning',
  }
  if (error) status = { label: 'Unable to load', tone: 'error' }
  else if (configured && data?.verified)
    status = { label: 'Verified for orders', tone: 'success' }
  else if (configured)
    status = { label: 'Email needs verification', tone: 'warning' }
  return (
    <>
      {!dialogOnly && <section
        className={financialStyles.setupSection}
        aria-label="Interac e-Transfer email"
        data-financial-capability="interac_etransfer"
        aria-busy={loading}
      >
        <div className={financialStyles.serviceIcon} aria-hidden="true">
          <img
            className={financialStyles.brandIllustration}
            src="/static/images/create-product/shop-payment-interac.png"
            alt=""
            width={40}
            height={40}
          />
        </div>
        <div className={financialStyles.sectionHeading}>
          <h4>Interac e-Transfer email</h4>
          <p className={financialStyles.serviceDescription}>
            For receiving direct Interac e-Transfers
          </p>
          {configured && (
            <p className={financialStyles.summary}>{data?.receivingEmail}</p>
          )}
          {!loading && (
            <ProfileStatus tone={status.tone}>{status.label}</ProfileStatus>
          )}
        </div>
        {settings && (loading ? (
          <Skeleton className={styles.actionSkeleton} />
        ) : (
          <span className={financialStyles.setupAction}>
            <ShiningButton
              variant="purple"
              size="compact"
              showArrow={false}
              onClick={
                error
                  ? () => void load()
                  : settings
                  ? openDialog
                  : () => onManage?.()
              }
            >
              {error
                ? 'Retry'
                : configured
                ? settings
                  ? 'Change'
                  : 'Manage'
                : 'Set up'}
            </ShiningButton>
          </span>
        ))}
      </section>}
      {dialogOnly && (loading || (!open && error)) && (
        <FadingDialog className={`${styles.dialog} ${financialStyles.setupDialog}`} aria-label="e-Transfer setup" onRequestClose={closeDialog}>
          <p role="status">{error || 'Loading e-Transfer settings…'}</p>
          {error && <ShiningButton onClick={() => void load()}>Retry</ShiningButton>}
          <ShiningButton variant="outline" onClick={closeDialog}>Back</ShiningButton>
        </FadingDialog>
      )}
      <AnimatePresence>
        {open && (
          <FadingDialog
            className={`${styles.dialog} ${financialStyles.setupDialog} ${financialStyles.interacDialog}`}
            aria-labelledby={titleId}
            aria-describedby={descriptionId}
            onRequestClose={() => !saving && closeDialog()}
          >
            <button
              type="button"
              className={financialStyles.stripeWizardClose}
              aria-label="Close e-Transfer settings"
              disabled={saving}
              onClick={closeDialog}
            >
              <X size={20} aria-hidden="true" />
            </button>
            <h3 id={titleId}>Set up e-Transfer email</h3>
            <p id={descriptionId}>
              This email is used to receive direct Interac e-Transfers from
              buyers. Saving it does not confirm a bank deposit.
            </p>
            <label className={styles.fieldLabel} htmlFor={inputId}>
              Receiving email
            </label>
            <input
              id={inputId}
              className={financialStyles.interacInput}
              type="email"
              autoComplete="email"
              value={draft}
              disabled={saving}
              aria-describedby={error ? errorId : undefined}
              onChange={(event) => setDraft(event.target.value)}
            />
            {error && (
              <p id={errorId} className={styles.error} role="alert">
                {error}
              </p>
            )}
            <DialogActions>
              <span>
                <ShiningButton
                  variant="outline"
                  size="compact"
                  showArrow={false}
                  disabled={saving}
                  onClick={closeDialog}
                >
                  Cancel
                </ShiningButton>
              </span>
              <span>
                <ShiningButton
                  variant="purple"
                  size="compact"
                  showArrow={false}
                  disabled={saving || !draft.trim()}
                  loading={saving}
                  onClick={() => void save()}
                >
                  Save
                </ShiningButton>
              </span>
            </DialogActions>
          </FadingDialog>
        )}
      </AnimatePresence>
    </>
  )
}

// Presentation-only shells: no inputs, form controls, or card-data collection.
export function CardFormPreview() {
  return (
    <div
      className={financialStyles.cardPreview}
      role="group"
      aria-label="Card form preview, not interactive"
    >
      <div className={financialStyles.previewGroup}>
        <p className={financialStyles.previewLabel}>Name on card</p>
        <div className={financialStyles.previewField}>
          <UserRound size={18} aria-hidden="true" />
          <span>Full name</span>
        </div>
      </div>
      <div className={financialStyles.previewGroup}>
        <p className={financialStyles.previewLabel}>Country or region</p>
        <div
          className={`${sortStyles.trigger} ${financialStyles.countryPreview}`}
        >
          <Globe size={18} aria-hidden="true" />
          <span className={financialStyles.country}>Canada</span>
          <ChevronDown size={16} aria-hidden="true" />
        </div>
        <div className={financialStyles.previewField}>Postal code</div>
      </div>
      <div className={financialStyles.previewGroup}>
        <p className={financialStyles.previewLabel}>Card information</p>
        <div className={financialStyles.previewField}>
          <CreditCard size={18} aria-hidden="true" />
          <span>Card number</span>
          <span className={financialStyles.brandHost} aria-hidden="true" />
        </div>
        <div className={financialStyles.cardDetailsRow}>
          <div className={financialStyles.previewField}>
            <CalendarDays size={18} aria-hidden="true" />
            <span>MM / YY</span>
          </div>
          <div className={financialStyles.previewField}>
            <span>CVC</span>
            <CircleHelp size={16} aria-hidden="true" />
          </div>
        </div>
      </div>
    </div>
  )
}

export function FinancialSettings({
  settings,
  onManage,
  focusToken = 0,
}: {
  settings: boolean
  onManage?: () => void
  focusToken?: number
}) {
  const { data, error, refresh, loading, userId } = useFinancialCapabilities()
  const [surface, setSurface] = useState<Capability | null>(null)
  const [showPaymentInfo, setShowPaymentInfo] = useState(false)
  const [cardResult, setCardResult] = useState<FinancialCapabilities['paymentMethod'] | null>(null)
  const [payoutManage, setPayoutManage] = useState(false)
  const surfaceOwner = useRef(userId)
  const [payoutDetail, setPayoutDetail] = useState<'unset' | 'ready' | 'under_review' | 'action_required'>('unset')
  const surfaceRef = useRef(surface)
  surfaceRef.current = surface
  const [reconcileErrors, setReconcileErrors] = useState<
    Record<Capability, string>
  >({ payment_method: '', payout_account: '' })
  const currentOwner = useRef(userId)
  currentOwner.current = userId
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const titleId = useId()
  const descriptionId = useId()
  useEffect(() => {
    if (
      settings &&
      (focusToken > 0 ||
        new URLSearchParams(window.location.search).get('focus') ===
          'payments-payouts')
    ) {
      document
        .getElementById('payments-payouts')
        ?.scrollIntoView({ block: 'start' })
    }
  }, [focusToken, settings])
  useEffect(() => {
    setSurface(null)
    setCardResult(null)
    clearPayoutInstance(userId)
    setPayoutDetail('unset')
    setReconcileErrors({ payment_method: '', payout_account: '' })
  }, [userId])
  useEffect(() => {
    if (!settings || !userId || !stripeSetupAvailable()) return undefined
    const lifecycle = { active: true }
    const url = new URL(window.location.href)
    const returning = url.searchParams.has('stripe_return')
    if (returning) {
      for (const key of [
        'stripe_return',
        'setup_intent',
        'setup_intent_client_secret',
        'redirect_status',
      ])
        url.searchParams.delete(key)
      window.history.replaceState(
        window.history.state,
        '',
        url.pathname + url.search + url.hash
      )
    }
    const reconcile = () => {
      for (const kind of ['payment_method', 'payout_account'] as const) {
        if (surfaceRef.current === kind) continue
        marketplaceRequest<{ payoutStatus?: typeof payoutDetail }>('/api/stripe/reconcile', 'POST', { kind, expectedUserId: userId })
          .then((result) => {
            if (lifecycle.active) {
              if (kind === 'payout_account' && result.payoutStatus) setPayoutDetail(result.payoutStatus)
              setReconcileErrors((current) => ({ ...current, [kind]: '' }))
              refresh().catch(() => {})
            }
          })
          .catch(() => {
            if (lifecycle.active)
              setReconcileErrors((current) => ({
                ...current,
                [kind]:
                  'Unable to refresh this setup. Return to Settings to retry.',
              }))
          })
      }
    }
    reconcile()
    window.addEventListener('focus', reconcile)
    return () => {
      lifecycle.active = false
      window.removeEventListener('focus', reconcile)
    }
  }, [settings, userId, refresh])
  const handleCardComplete = async (method: FinancialCapabilities['paymentMethod']) => {
    if (!mounted.current || currentOwner.current !== userId || method.status !== 'set') return
    setCardResult(method)
    await refresh()
    if (mounted.current && currentOwner.current === userId)
      window.dispatchEvent(new Event('marketplace-financial-changed'))
  }
  const handlePayoutStatus = useCallback(async (status?: typeof payoutDetail) => {
    if (!mounted.current || currentOwner.current !== userId) return
    if (status) setPayoutDetail(status)
    setReconcileErrors((old) => ({ ...old, payout_account: '' }))
    await refresh()
    if (mounted.current && currentOwner.current === userId)
      window.dispatchEvent(new Event('marketplace-financial-changed'))
  }, [refresh, userId])
  const payment = surface === 'payment_method'
  const paymentMode = data?.paymentMethod.status === 'set' ? 'change' : 'setup'
  const paymentTitle =
    paymentMode === 'change' ? 'Change payment method' : 'Set up payment method'
  const close = () => {
    const closing = surface
    setSurface(null)
    setCardResult(null)
    if (closing === 'payout_account' && userId && stripeSetupAvailable())
      void marketplaceRequest<{ payoutStatus?: typeof payoutDetail }>('/api/stripe/reconcile', 'POST', { kind: closing, expectedUserId: userId })
        .then((result) => handlePayoutStatus(result.payoutStatus))
        .catch(() => {
          if (mounted.current && currentOwner.current === userId)
            setReconcileErrors((old) => ({ ...old, payout_account: 'Unable to refresh payout status. Retry in Settings.' }))
        })
  }
  const handleDialogKeyDown = (
    event: React.KeyboardEvent<HTMLDialogElement>
  ) => {
    if (event.key !== 'Tab') return
    const controls = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>(
        'a[href], iframe:not([tabindex="-1"]), button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]'
      )
    ).filter(
      (control) =>
        control.getBoundingClientRect().height > 0 &&
        getComputedStyle(control).visibility !== 'hidden'
    )
    const first = controls[0]
    const last = controls[controls.length - 1]
    if (
      (!event.shiftKey && document.activeElement === last) ||
      (event.shiftKey && document.activeElement === first)
    ) {
      event.preventDefault()
      ;(event.shiftKey ? last : first)?.focus()
    }
  }
  return (
    <section
      id="payments-payouts"
      className={financialStyles.section}
      aria-label="Payment & transfer setup"
      aria-busy={loading}
    >
      <header className={`${styles.panelHeader} ${financialStyles.infoHeader}`}>
        <h3>Payment &amp; transfer setup</h3>
        <button
          type="button"
          className={financialStyles.infoButton}
          aria-label="About payment and transfer setup"
          onClick={() => setShowPaymentInfo(true)}
        >
          <CircleHelp size={20} aria-hidden="true" />
        </button>
      </header>
      {showPaymentInfo && (
        <FadingDialog
          className={`${styles.dialog} ${financialStyles.infoDialog}`}
          aria-label="About payment and transfer setup"
          onRequestClose={() => setShowPaymentInfo(false)}
        >
          <button
            type="button"
            className={financialStyles.infoClose}
            aria-label="Close information"
            onClick={() => setShowPaymentInfo(false)}
          >
            <X size={20} aria-hidden="true" />
          </button>
          <h3>How payment &amp; transfer setup works</h3>
          <div className={financialStyles.infoBody}>
            <p className={financialStyles.infoLead}>
              These options support different jobs in UU. Paying for a purchase
              and receiving money from a sale are separate flows.
            </p>
            <div className={financialStyles.infoCards}>
              <section className={financialStyles.infoCard}>
                <div className={financialStyles.infoCardHeader}>
                  <h4>Stripe payment method</h4>
                  <span className={financialStyles.infoBadge}>
                    Buyer payments
                  </span>
                </div>
                <p>
                  Save a card for eligible UU purchases made through Stripe.
                </p>
                <ul className={financialStyles.infoList}>
                  <li>
                    Your card details are handled by Stripe, our third-party
                    payment provider.
                  </li>
                  <li>
                    Saving a payment method does not charge you immediately.
                  </li>
                  <li>
                    Use this when you want to pay inside supported UU Stripe
                    checkout flows.
                  </li>
                </ul>
              </section>
              <section className={financialStyles.infoCard}>
                <div className={financialStyles.infoCardHeader}>
                  <h4>Stripe payouts</h4>
                  <span className={financialStyles.infoBadge}>
                    Seller payouts
                  </span>
                </div>
                <p>
                  Set up a separate seller payout account for eligible UU Pay
                  proceeds.
                </p>
                <ul className={financialStyles.infoList}>
                  <li>
                    Stripe handles identity checks, onboarding, and payout bank
                    account details on its own platform.
                  </li>
                  <li>
                    Complete setup in UU using Stripe’s secure embedded form.
                    Stripe may open a separate verification window if needed.
                  </li>
                  <li>
                    UU checks your Stripe status after setup and only shows
                    payouts as ready when Stripe says the account is usable.
                  </li>
                </ul>
              </section>
              <section className={financialStyles.infoCard}>
                <div className={financialStyles.infoCardHeader}>
                  <h4>Interac e-Transfer email</h4>
                  <span className={financialStyles.infoBadge}>
                    Direct transfer
                  </span>
                </div>
                <p>
                  Save the email you want buyers to use for direct Interac
                  e-Transfers.
                </p>
                <ul className={financialStyles.infoList}>
                  <li>
                    This mainly makes direct transfers more convenient between
                    users.
                  </li>
                  <li>
                    UU does not hold these funds, protect this payment flow, or
                    confirm that the transfer was actually sent or received.
                  </li>
                  <li>
                    Saving the email also does not enable bank Autodeposit by
                    itself.
                  </li>
                </ul>
              </section>
            </div>
            <div className={financialStyles.infoNote}>
              <strong>Important:</strong> Stripe payment methods, Stripe
              payouts, and Interac e-Transfer are separate. A buyer card does
              not create a seller payout account, and an Interac email is not a
              Stripe payout method.
            </div>
          </div>
        </FadingDialog>
      )}
      {(['payment_method', 'payout_account'] as const).map((capability) => {
        const isPayment = capability === 'payment_method'
        const value = isPayment ? data?.paymentMethod : data?.payoutAccount
        const display = isPayment
          ? data?.paymentMethod.brand
          : data?.payoutAccount.institution
        const capabilityError = error || reconcileErrors[capability]
        if (!loading) {
          const summary =
            value && value.status !== 'unset' && (display || value.last4)
              ? `${display || (isPayment ? 'Payment method' : 'Bank account')}${
                  value.last4 ? ` •••• ${value.last4}` : ''
                }`
              : undefined
          return (
            <FinancialCapabilitySection
              key={capability}
              capability={capability}
              status={value?.status || 'unset'}
              summary={settings ? summary : undefined}
              showAction={settings}
              payoutDetail={isPayment ? undefined : payoutDetail}
              action={{
                onStart: () => {
                  if (!settings) {
                    onManage?.()
                    return
                  }
                  if (capabilityError || (!isPayment && payoutDetail === 'under_review' && value?.status === 'needs_attention')) {
                    if (!stripeSetupAvailable()) return refresh()
                    return marketplaceRequest<{ payoutStatus?: typeof payoutDetail }>('/api/stripe/reconcile', 'POST', { kind: capability, expectedUserId: userId })
                      .then((result) => {
                        if (!mounted.current || currentOwner.current !== userId) return
                        if (capability === 'payout_account' && result.payoutStatus) setPayoutDetail(result.payoutStatus)
                        setReconcileErrors((old) => ({ ...old, [capability]: '' }))
                        return refresh()
                      })
                      .catch(() => {})
                  }
                  surfaceOwner.current = userId
                  setCardResult(null)
                  setPayoutManage(data?.payoutAccount.status === 'ready')
                  setSurface(capability)
                },
                error: capabilityError,
              }}
            />
          )
        }
        return (
          <div
            className={`${styles.accountRow} ${financialStyles.row}`}
            key={capability}
            data-financial-capability={capability}
          >
            <div>
              <span className={styles.fieldLabel}>
                {capabilityTitle(capability)}
              </span>
            </div>
            {loading && (
              <Skeleton
                className={
                  settings ? styles.actionSkeleton : styles.badgeSkeleton
                }
              />
            )}
          </div>
        )
      })}
      <InteracReceivingEmail
        userId={userId}
        settings={settings}
        onManage={onManage}
      />
      <AnimatePresence>
        {settings && surface && surfaceOwner.current === userId && (
          <FadingDialog
            key={`${userId || 'anonymous'}:${surface}`}
            className={`${styles.dialog} ${financialStyles.setupDialog} ${financialStyles.stripeWizardDialog} ${payment ? financialStyles.paymentDialog : financialStyles.payoutWizardDialog}`}
            aria-labelledby={titleId}
            aria-describedby={descriptionId}
            focusAtTop
            allowExternalOverlays={!payment}
            dismissOnBackdrop={false}
            onRequestClose={close}
            onKeyDownCapture={payment ? handleDialogKeyDown : undefined}
          >
            <h3 id={titleId} className={financialStyles.stripeSrOnly}>{payment ? paymentTitle : payoutManage ? 'Manage payouts' : 'Set up payouts'}</h3>
            <p id={descriptionId} className={financialStyles.stripeSrOnly}>Stripe secure account setup</p>
            <button type="button" className={financialStyles.stripeWizardClose} aria-label="Close setup" onClick={close}><X size={20} aria-hidden="true" /></button>
            {payment ? (
              <div data-stripe-setup-wizard="payment">
                <MultiStepForm controlledStep={cardResult ? 1 : 0} hideFooter naturalHeight progressLabel="Payment setup progress" steps={[
                  { title: paymentTitle, description: 'Add or change a card for eligible UU purchases.', content: <div className={financialStyles.stripeSetupContent}>
                    <p className={financialStyles.stripePrivacy}><CreditCard size={18} aria-hidden="true" /><span>Your full card details are submitted directly to Stripe, our third-party payment provider. UU does not collect or store them. UU receives limited payment information, such as the card brand, last four digits and status. <a href="https://stripe.com/privacy" target="_blank" rel="noreferrer">Stripe privacy policy</a>.</span></p>
                    <StripeCardSetup mode={paymentMode} preview={<CardFormPreview />} onCancel={close} onComplete={handleCardComplete} />
                  </div> },
                  { title: 'Payment method saved', description: 'Confirmed by Stripe and UU.', content: <div className={financialStyles.stripeResult}>
                    <CreditCard size={48} aria-hidden="true" />
                    <h3>Your payment method is saved</h3>
                    <p>Saving your card does not charge you.</p>
                    {cardResult?.last4 && <p className={financialStyles.stripeResultSummary}>{cardResult.brand || 'Card'} •••• {cardResult.last4}</p>}
                    <ShiningButton variant="purple" showArrow={false} onClick={close}>Done</ShiningButton>
                  </div> },
                ]} onContinue={async () => false} publishAction={null} />
              </div>
            ) : userId && stripeSetupAvailable() ? (
              <StripePayoutSetup user={userId} manage={payoutManage} onClose={close} onStatus={handlePayoutStatus} />
            ) : (
              <div className={financialStyles.stripeSetupContent}>
                <h3>Set up payouts</h3>
                <p role="alert">Secure Stripe setup is unavailable in this session. Return to Settings and try again.</p>
                <ShiningButton variant="outline" showArrow={false} onClick={close}>Close</ShiningButton>
              </div>
            )}
          </FadingDialog>
        )}
      </AnimatePresence>
    </section>
  )
}
