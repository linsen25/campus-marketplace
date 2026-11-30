import { useEffect, useRef, useState } from 'react'

import ShiningButton from '@/components/animata/button/shining-button'
import { ActionTone } from '@/components/ui/action-tone'
import PricingCard from '@/components/pricing-card'
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog'
import { FadingDialog } from '@/components/ui/fading-dialog'
import { FileDrop } from '@/components/velora/file-drop'
import { useOwnShopProfile } from '@/hooks/use-own-shop-profile'
import { validUsername } from '@/lib/auth-username'
import {
  shopCategories,
  shopIdentityError,
  shopPath,
} from '@/lib/shop-presentation'
import type { ShopIdentity } from '@/lib/shop-presentation'
import type { DevShopTier } from '@/hooks/use-shop-membership-access'
import type { ShopMembership } from '@/types/shop-membership'

import { demoShopIdentity, lunaStudioDemo } from './shop-demo-data'
import styles from './shop-membership-settings.module.css'

function displayDate(value: string | null) {
  if (!value) return 'Not available'
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? 'Not available'
    : date.toLocaleDateString('en-CA', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
}

function elapsedMembership(start: string | null) {
  if (!start) return 'Not available'
  const date = new Date(start)
  if (Number.isNaN(date.getTime()) || date.getTime() > Date.now())
    return 'Not available'
  const days = Math.max(0, Math.floor((Date.now() - date.getTime()) / 86400000))
  if (days === 0) return 'Started today'
  if (days < 30) return `${days} ${days === 1 ? 'day' : 'days'}`
  const months = Math.floor(days / 30)
  const remaining = days % 30
  return remaining ? `${months} mo ${remaining} d` : `${months} mo`
}

function membershipSummary(membership: ShopMembership | null) {
  if (!membership)
    return {
      plan: 'No active plan',
      start: null,
      end: null,
      billing: 'No active billing cycle',
      renewal: 'Not scheduled',
      status: 'Not active',
    }
  const trial = membership.status === 'trial'
  return {
    plan: trial
      ? 'Pro Trial'
      : membership.effectiveTier
      ? membership.effectiveTier === 'plus'
        ? 'Plus'
        : 'Pro'
      : 'No active plan',
    start: membership.currentTermStart,
    end: membership.currentTermEnd,
    billing: trial
      ? 'Free Trial · no automatic billing'
      : membership.purchaseMode
      ? membership.purchaseMode === 'auto_renew'
        ? 'Auto-renew'
        : 'One-month term'
      : 'Not available',
    renewal:
      membership.purchaseMode === 'auto_renew'
        ? 'Provider-managed'
        : 'Not scheduled',
    status:
      membership.status === 'trial'
        ? 'Trial active'
        : membership.status === 'active'
        ? 'Active'
        : membership.status === 'grace'
        ? 'Grace period'
        : membership.status === 'suspended'
        ? 'Suspended'
        : 'Not active',
  }
}

const plusFeatures = [
  'Your own storefront',
  'Product & inventory management',
  'Product search & filters',
  'Customer reviews',
  'Basic sales analytics',
  'Billing & sales records',
]

const proFeatures = [
  'Everything in Plus',
  'Advanced product insights',
  'Revenue distribution & top sellers',
  'Featured Shop promotion',
  'Promotion performance analytics',
]

const localTrialResetEnabled =
  process.env.NEXT_PUBLIC_LOCAL_TRIAL_RESET_ENABLED === 'true' &&
  process.env.NEXT_PUBLIC_SUPABASE_URL === 'http://127.0.0.1:55321'

/** Shop Settings presentation: real billing status is never replaced with dev simulation. */
export function ShopMembershipSettings({
  membership,
  simulation,
  simulationStartedAt,
  onExitSimulation,
  onSetupRequested,
  onMembershipReset,
  demo = false,
}: {
  membership: ShopMembership | null
  simulation: DevShopTier | null
  simulationStartedAt: string | null
  onExitSimulation: () => void
  onSetupRequested?: () => void
  onMembershipReset?: () => void
  /** Explicit, development-only data is injected by the Home shell. */
  demo?: boolean
}) {
  const profile = useOwnShopProfile(!demo)
  const [confirmExit, setConfirmExit] = useState(false)
  const [confirmMembershipReset, setConfirmMembershipReset] = useState(false)
  const [membershipResetting, setMembershipResetting] = useState(false)
  const [membershipResetError, setMembershipResetError] = useState('')
  const [changeOpen, setChangeOpen] = useState(false)
  const [previewNotice, setPreviewNotice] = useState('')
  const [editOpen, setEditOpen] = useState(false)
  const [editSaving, setEditSaving] = useState(false)
  const [editError, setEditError] = useState('')
  const [editBase, setEditBase] = useState<string | null>(null)
  const [draft, setDraft] = useState<ShopIdentity>({
    shopName: '',
    category: '',
    description: '',
  })
  const [demoPreview, setDemoPreview] = useState<ShopIdentity | null>(null)
  const [canceling, setCanceling] = useState(false)
  const [billingNotice, setBillingNotice] = useState('')
  const [logoSaving, setLogoSaving] = useState(false)
  const [logoNotice, setLogoNotice] = useState('')
  const [changeScrolling, setChangeScrolling] = useState(false)
  const [storeUsername, setStoreUsername] = useState<string | null>(null)
  const [storeOrigin, setStoreOrigin] = useState('')
  const [storeUrlNotice, setStoreUrlNotice] = useState('')
  const changeScrollIdle = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(
    () => () => {
      if (changeScrollIdle.current) clearTimeout(changeScrollIdle.current)
    },
    []
  )

  useEffect(() => {
    let active = true
    if (
      demo ||
      profile.status !== 'ready' ||
      !profile.shop ||
      !profile.shop.ownerId
    ) {
      setStoreUsername(null)
      setStoreOrigin('')
      return () => {
        active = false
      }
    }

    setStoreOrigin(window.location.origin)
    fetch('/api/profile/account', {
      credentials: 'same-origin',
      cache: 'no-store',
    })
      .then(async (response) => {
        if (!response.ok) return null
        const body = await response.json().catch(() => null)
        return validUsername(body?.username) ? body.username : null
      })
      .then((username) => {
        if (active) setStoreUsername(username)
      })
      .catch(() => {
        if (active) setStoreUsername(null)
      })

    return () => {
      active = false
    }
  }, [demo, profile.shop, profile.status])

  const summary = membershipSummary(membership)
  const currentFeatures =
    summary.plan === 'Pro' || summary.plan === 'Pro Trial'
      ? proFeatures
      : summary.plan === 'Plus'
      ? plusFeatures
      : []
  const storeUrl =
    profile.status === 'ready' && profile.shop && storeUsername && storeOrigin
      ? `${storeOrigin}${shopPath(storeUsername)}`
      : null

  const copyStoreUrl = async () => {
    if (!storeUrl || !navigator.clipboard?.writeText) {
      setStoreUrlNotice('Copy is unavailable in this browser.')
      return
    }
    try {
      await navigator.clipboard.writeText(storeUrl)
      setStoreUrlNotice('Store URL copied.')
    } catch {
      setStoreUrlNotice('Unable to copy the Store URL. Please try again.')
    }
  }
  const cancelAutoRenew = async () => {
    if (canceling || demo) return
    setCanceling(true)
    setBillingNotice('')
    try {
      const response = await fetch('/api/shop/billing/cancel', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-Marketplace-Request': '1',
        },
        body: '{}',
      })
      const body = await response.json().catch(() => null)
      if (!response.ok)
        throw new Error(body?.error || 'Unable to cancel auto-renew.')
      setBillingNotice(
        body?.status === 'already_requested'
          ? 'Auto-renew is already scheduled to end at the current term boundary.'
          : 'Auto-renew has been scheduled to end at the current term boundary.'
      )
    } catch (error) {
      setBillingNotice(
        error instanceof Error ? error.message : 'Unable to cancel auto-renew.'
      )
    } finally {
      setCanceling(false)
    }
  }
  const resetLocalMembership = async () => {
    if (!localTrialResetEnabled || membershipResetting) return
    setMembershipResetting(true)
    setMembershipResetError('')
    try {
      const response = await fetch('/api/dev/local-trial-reset', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-Marketplace-Request': '1',
        },
        body: '{}',
      })
      const body = await response.json().catch(() => null)
      if (!response.ok)
        throw new Error(body?.error || 'Unable to exit the local Trial.')
      onMembershipReset?.()
      setConfirmMembershipReset(false)
    } catch (reason) {
      setMembershipResetError(
        reason instanceof Error
          ? reason.message
          : 'Unable to exit the local Trial.'
      )
    } finally {
      setMembershipResetting(false)
    }
  }
  const startCheckout = async ({
    tier,
    billingTerm,
  }: {
    tier: 'plus' | 'pro'
    billingTerm: 'one_month' | 'auto_renew'
  }) => {
    if (!membership) throw new Error('Shop membership is unavailable.')
    const response = await fetch('/api/shop/billing/checkout', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        'X-Marketplace-Request': '1',
      },
      body: JSON.stringify({
        tier,
        billingTerm,
        membershipRevision: membership.revision,
        actionId: crypto.randomUUID(),
      }),
    })
    const body = await response.json().catch(() => null)
    if (!response.ok || typeof body?.checkoutUrl !== 'string')
      throw new Error(body?.error || 'Shop Billing checkout is unavailable.')
    window.location.assign(body.checkoutUrl)
  }

  const noteChangePlanScroll = () => {
    setChangeScrolling(true)
    if (changeScrollIdle.current) clearTimeout(changeScrollIdle.current)
    changeScrollIdle.current = setTimeout(() => setChangeScrolling(false), 600)
  }

  const saveShopLogo = async (files: File[]) => {
    const file = files[0]
    if (demo || !file || files.length !== 1) return
    if (
      !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
      file.size < 1 ||
      file.size > 3145728
    ) {
      setLogoNotice('Choose one JPEG, PNG, or WebP logo up to 3 MB.')
      return
    }
    const version = profile.shop?.logoPath?.match(
      /([0-9a-f-]{36})\.webp$/i
    )?.[1]
    setLogoSaving(true)
    setLogoNotice('')
    try {
      const response = await fetch('/api/shop/logo', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': file.type,
          'X-Marketplace-Request': '1',
          'X-Shop-Logo-Action': crypto.randomUUID(),
          'X-Shop-Logo-Version': version || 'none',
        },
        body: file,
      })
      const body = await response.json().catch(() => null)
      if (!response.ok)
        throw new Error(
          body?.error || 'Unable to save Shop Logo. Please retry.'
        )
      await profile.refresh()
      setLogoNotice('Shop Logo saved.')
    } catch (reason) {
      setLogoNotice(
        reason instanceof Error
          ? reason.message
          : 'Unable to save Shop Logo. Please retry.'
      )
    } finally {
      setLogoSaving(false)
    }
  }

  const openEditor = () => {
    if (demo) {
      setDraft(
        demoPreview || {
          shopName: demoShopIdentity.shopName,
          category: lunaStudioDemo.category,
          description: lunaStudioDemo.about,
        }
      )
      setEditBase(null)
    } else {
      if (profile.status !== 'ready' || !profile.shop || !profile.etag) return

      setDraft({
        shopName: profile.shop.name,
        category: profile.shop.category,
        description: profile.shop.description,
      })
      setEditBase(profile.etag)
    }

    setEditError('')
    setEditOpen(true)
  }

  const saveEditor = async () => {
    if (editSaving) return

    const next: ShopIdentity = {
      shopName: draft.shopName.trim(),
      category: draft.category,
      description: draft.description.trim(),
    }

    const validationError = demo
      ? !next.shopName || next.shopName.length > 40
        ? 'Use a Shop name between 1 and 40 characters.'
        : !next.description || next.description.length > 200
        ? 'Use a description between 1 and 200 characters.'
        : !next.category
        ? 'Choose a Shop category.'
        : ''
      : shopIdentityError(next)

    if (validationError) {
      setEditError(validationError)
      return
    }

    if (demo) {
      setDemoPreview(next)
      setEditOpen(false)
      return
    }

    if (profile.status !== 'ready' || !profile.shop || !editBase) {
      setEditError('Shop profile unavailable. Reopen Settings to retry.')
      return
    }

    setEditSaving(true)
    setEditError('')

    try {
      await profile.save(next, editBase)
      setEditOpen(false)
    } catch (error) {
      setEditError(
        error instanceof Error
          ? error.message
          : 'Unable to save Shop details. Please retry.'
      )
    } finally {
      setEditSaving(false)
    }
  }
  const shopName = demo
    ? demoPreview?.shopName || demoShopIdentity.shopName
    : profile.status === 'ready' && profile.shop?.name
    ? profile.shop.name
    : profile.status === 'loading'
    ? 'Loading Shop name…'
    : profile.status === 'absent'
    ? 'Not set'
    : 'Unable to load'

  const needsInitialSetup =
    !demo &&
    Boolean(membership?.canProvisionInitialShop) &&
    profile.status === 'absent'

  return (
    <section
      className={styles.page}
      aria-label="Shop Settings"
      data-shop-settings-v1="true"
    >
      <section className={styles.panel} data-shop-membership-settings="true">
        <header>
          <div>
            <p className={styles.eyebrow}>Shop Settings</p>
            <h2>Membership &amp; Shop details</h2>
            <p className={styles.subtitle}>
              Manage your membership and key shop details.
            </p>
          </div>
        </header>
        <dl className={styles.rows}>
          <div>
            <dt>Shop Name</dt>
            <dd>{shopName}</dd>
          </div>
          <div>
            <dt>Current Plan</dt>
            <dd>{summary.plan}</dd>
          </div>
          <div>
            <dt>Membership Status</dt>
            <dd>{summary.status}</dd>
          </div>
          <div>
            <dt>Start Date</dt>
            <dd>{displayDate(summary.start)}</dd>
          </div>
          <div>
            <dt>Term End Date</dt>
            <dd>{displayDate(summary.end)}</dd>
          </div>
          <div>
            <dt>Membership Duration</dt>
            <dd>{elapsedMembership(summary.start)}</dd>
          </div>
          <div>
            <dt>Billing Cycle</dt>
            <dd>{summary.billing}</dd>
          </div>
          <div>
            <dt>Renewal Status</dt>
            <dd>{summary.renewal}</dd>
          </div>
        </dl>
        {currentFeatures.length > 0 && (
          <div className={styles.includedFeatures}>
            <h3>Included features</h3>
            <ul>
              {currentFeatures.map((feature) => (
                <li key={feature}>{feature}</li>
              ))}
            </ul>
          </div>
        )}
        <div className={styles.actions}>
          <ShiningButton
            variant="purple"
            size="compact"
            showArrow={false}
            onClick={() => {
              setPreviewNotice('')
              setChangeOpen(true)
            }}
          >
            Change plan
          </ShiningButton>
          <ShiningButton
            variant="red"
            size="compact"
            showArrow={false}
            loading={canceling}
            disabled={
              demo || membership?.purchaseMode !== 'auto_renew' || canceling
            }
            onClick={() => void cancelAutoRenew()}
          >
            Cancel plan
          </ShiningButton>
        </div>
        <p className={styles.actionNote}>
          {billingNotice ||
            (membership?.purchaseMode === 'auto_renew'
              ? 'Canceling auto-renew keeps your paid access until the current term ends.'
              : 'One-month plans do not renew automatically.')}
        </p>
      </section>

      <section className={styles.panel} aria-label="Shop configuration">
        <header>
          <div>
            <p className={styles.eyebrow}>Shop Configuration</p>
            <h2>Shop settings</h2>
            <p className={styles.subtitle}>
              Your existing shop profile information.
            </p>
          </div>
        </header>
        <div className={styles.logoSummary}>
          <div
            className={styles.logoPlaceholder}
            aria-label={
              profile.status === 'ready' && profile.shop?.logoPath
                ? 'Shop Logo configured'
                : 'No Shop Logo configured'
            }
          >
            <span aria-hidden="true">
              {shopName.slice(0, 1).toUpperCase() || 'S'}
            </span>
          </div>
          <div>
            <h3>Shop Avatar / Logo</h3>
            <p>
              {profile.status === 'ready' && profile.shop?.logoPath
                ? 'A private Shop Logo is configured.'
                : 'No Shop Logo yet.'}
            </p>
          </div>
        </div>
        <dl className={styles.rows}>
          <div>
            <dt>Shop Name</dt>
            <dd>{shopName}</dd>
          </div>
          <div>
            <dt>Category</dt>
            <dd>
              {demo
                ? demoPreview?.category || lunaStudioDemo.category
                : profile.status === 'ready'
                ? profile.shop?.category || 'Not set'
                : profile.status === 'absent'
                ? 'Not set'
                : profile.status === 'loading'
                ? 'Loading...'
                : 'Unable to load'}
            </dd>
          </div>
          <div>
            <dt>Description</dt>
            <dd>
              {demo
                ? demoPreview?.description || lunaStudioDemo.about
                : profile.status === 'ready'
                ? profile.shop?.description || 'Not set'
                : profile.status === 'absent'
                ? 'Not set'
                : profile.status === 'loading'
                ? 'Loading...'
                : 'Unable to load'}
            </dd>
          </div>
          <div>
            <dt>Shop Profile</dt>
            <dd>
              {demo
                ? 'Local preview only'
                : profile.status === 'ready'
                ? 'Available'
                : profile.status === 'absent'
                ? 'Not set'
                : profile.status === 'loading'
                ? 'Loading...'
                : 'Unable to load'}
            </dd>
          </div>
          <div>
            <dt>Public Store URL</dt>
            <dd>
              {storeUrl ||
                (profile.status === 'absent'
                  ? 'Not set'
                  : profile.status === 'loading'
                  ? 'Loading...'
                  : 'Unavailable')}
            </dd>
          </div>
        </dl>
        <div className={styles.storeActions}>
          <div className={styles.storeAction}>
            <ShiningButton
              variant="purple"
              size="compact"
              showArrow={false}
              disabled={
                !demo &&
                !needsInitialSetup &&
                (profile.status !== 'ready' || !profile.shop || !profile.etag)
              }
              onClick={() => {
                if (needsInitialSetup) {
                  onSetupRequested?.()
                  return
                }
                openEditor()
              }}
            >
              Edit shop details
            </ShiningButton>
          </div>
          <div className={styles.storeAction}>
            <ShiningButton
              variant="outline"
              size="compact"
              showArrow={false}
              disabled={!storeUrl}
              onClick={() => void copyStoreUrl()}
            >
              Copy Store URL
            </ShiningButton>
          </div>
          <div className={styles.storeAction}>
            {storeUrl ? (
              <ShiningButton
                variant="green"
                size="compact"
                href={shopPath(storeUsername!)}
              >
                Go to my store
              </ShiningButton>
            ) : (
              <ShiningButton variant="green" size="compact" disabled={true}>
                Go to my store
              </ShiningButton>
            )}
          </div>
        </div>
        {!demo && profile.status === 'ready' && profile.shop && (
          <div className={styles.editActions}>
            <FileDrop
              inputId="shop-settings-logo-file"
              inputLabel="Replace Shop Logo"
              accept="image/jpeg,image/png,image/webp"
              multiple={false}
              showFiles={false}
              files={[]}
              onFiles={(files) => void saveShopLogo(files)}
            >
              <ShiningButton
                variant="green"
                size="compact"
                showArrow={false}
                loading={logoSaving}
                disabled={logoSaving}
              >
                {profile.shop.logoPath ? 'Replace Shop Logo' : 'Add Shop Logo'}
              </ShiningButton>
            </FileDrop>
          </div>
        )}
        <p className={styles.actionNote}>
          {demo
            ? 'Local preview only. Changes will not be saved to your account.'
            : 'Manage your Shop name, category, and public description.'}
        </p>
        {logoNotice && <p className={styles.actionNote}>{logoNotice}</p>}
        {storeUrlNotice && (
          <p className={styles.actionNote}>{storeUrlNotice}</p>
        )}
      </section>

      {process.env.NODE_ENV === 'development' && (
        <section className={styles.testing} aria-label="Development testing">
          <header>
            <div>
              <p className={styles.eyebrow}>Development Testing</p>
              <h2>Local membership simulation</h2>
              <p className={styles.subtitle}>
                Preview-only data. No real subscription or payment is changed.
              </p>
            </div>
            <span className={styles.demo}>Dev only</span>
          </header>
          <dl className={styles.rows}>
            <div>
              <dt>Simulated Plan</dt>
              <dd>
                {simulation
                  ? `Test ${simulation === 'plus' ? 'Plus' : 'Pro'}`
                  : demo
                  ? 'Demo preview'
                  : 'Not running'}
              </dd>
            </div>
            <div>
              <dt>Simulation Started</dt>
              <dd>{displayDate(simulationStartedAt)}</dd>
            </div>
          </dl>
          <div className={styles.testingActions}>
            <ShiningButton
              variant="outline"
              size="compact"
              showArrow={false}
              disabled={!simulation}
              onClick={() => setConfirmExit(true)}
            >
              Exit Simulate
            </ShiningButton>
            <ShiningButton
              variant="red"
              size="compact"
              showArrow={false}
              disabled={!localTrialResetEnabled || membershipResetting}
              loading={membershipResetting}
              onClick={() => {
                setMembershipResetError('')
                setConfirmMembershipReset(true)
              }}
            >
              Exit Membership (DEV ONLY)
            </ShiningButton>
          </div>
          <p className={styles.actionNote}>
            {localTrialResetEnabled
              ? 'Reset is available only for the isolated Local Trial account. It never changes cloud Membership data.'
              : 'Exit Membership is unavailable: no development-only reset endpoint is configured.'}
          </p>
        </section>
      )}

      {editOpen && (
        <FadingDialog
          className={styles.editDialog}
          aria-label="Edit shop details"
          focusAtTop={true}
          tabIndex={-1}
          dismissOnBackdrop={!editSaving}
          onRequestClose={() => {
            if (!editSaving) setEditOpen(false)
          }}
        >
          <div className={styles.changeHeading}>
            <div>
              <h3>Edit shop details</h3>
              <p>Manage your Shop identity and public information.</p>
            </div>
            <button
              type="button"
              className={styles.close}
              aria-label="Close shop editor"
              disabled={editSaving}
              onClick={() => setEditOpen(false)}
            >
              ×
            </button>
          </div>

          {demo && (
            <p className={styles.previewWarning}>
              Preview only — changes will not be saved to your account.
            </p>
          )}

          <form
            className={styles.editForm}
            onSubmit={(event) => {
              event.preventDefault()
              void saveEditor()
            }}
          >
            <label className={styles.editField}>
              <span>Shop Name</span>
              <input
                type="text"
                maxLength={40}
                required
                disabled={editSaving}
                value={draft.shopName}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    shopName: event.target.value,
                  }))
                }
              />
            </label>

            <label className={styles.editField}>
              <span>Category</span>
              <select
                value={draft.category}
                required
                disabled={editSaving}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    category: event.target.value,
                  }))
                }
              >
                <option value="" disabled>
                  Select a category
                </option>
                {demo && (
                  <option value={lunaStudioDemo.category}>
                    {lunaStudioDemo.category} (Demo)
                  </option>
                )}
                {shopCategories.map((category) => (
                  <option key={category} value={category}>
                    {category}
                  </option>
                ))}
              </select>
            </label>

            <label className={styles.editField}>
              <span>Description</span>
              <textarea
                rows={4}
                maxLength={200}
                required
                disabled={editSaving}
                value={draft.description}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    description: event.target.value,
                  }))
                }
              />
              <small>{draft.description.length}/200 characters</small>
            </label>

            {editError && (
              <p className={styles.editError} role="alert">
                {editError}
              </p>
            )}

            <div className={styles.editFooter}>
              <button
                type="button"
                className={styles.editCancel}
                disabled={editSaving}
                onClick={() => setEditOpen(false)}
              >
                Cancel
              </button>
              <button
                type="submit"
                className={styles.editSave}
                disabled={editSaving}
              >
                {editSaving
                  ? 'Saving...'
                  : demo
                  ? 'Apply preview'
                  : 'Save changes'}
              </button>
            </div>
          </form>
        </FadingDialog>
      )}
      {changeOpen && (
        <FadingDialog
          className={styles.changeDialog}
          aria-label="Change Shop plan preview"
          focusAtTop={true}
          tabIndex={-1}
          onRequestClose={() => setChangeOpen(false)}
        >
          <div className={styles.changeHeading}>
            <div>
              <h3>Change plan</h3>
              <p>Explore your existing UU Shop plans.</p>
              <p className={styles.changeMode}>
                Paid plans are not available yet. Checkout remains Test Mode.
              </p>
            </div>
            <button
              type="button"
              aria-label="Close change plan"
              className={styles.close}
              onClick={() => setChangeOpen(false)}
            >
              ×
            </button>
          </div>
          <p className={styles.previewWarning}>
            Checkout remains Test Mode and server-authorized.
          </p>
          <div
            className={styles.pricingPreview}
            data-scrolling={changeScrolling || undefined}
            onScroll={noteChangePlanScroll}
          >
            <PricingCard
              purchaseUnavailable={true}
              onPreviewNotice={setPreviewNotice}
              onCheckout={startCheckout}
            />
          </div>
          {previewNotice && (
            <p role="status" className={styles.actionNote}>
              {previewNotice}
            </p>
          )}
        </FadingDialog>
      )}

      {confirmExit && (
        <ConfirmationDialog
          tone={ActionTone.Danger}
          title="Exit test membership?"
          description="This clears only this browser's local development simulation. It does not cancel or change any real Shop membership."
          onRequestClose={() => setConfirmExit(false)}
          cancel={{
            label: 'Keep test membership',
            onClick: () => setConfirmExit(false),
          }}
          confirm={{
            label: 'Exit test membership',
            onClick: () => {
              onExitSimulation()
              setConfirmExit(false)
            },
          }}
        />
      )}
      {confirmMembershipReset && (
        <ConfirmationDialog
          tone={ActionTone.Danger}
          title="Exit Local Trial Membership?"
          description="This is available only in the isolated local Stack. It removes this test account's Trial history after refusing accounts with Shops, listings, orders, or provider records."
          error={membershipResetError}
          dismissDisabled={membershipResetting}
          onRequestClose={() => {
            if (!membershipResetting) setConfirmMembershipReset(false)
          }}
          cancel={{
            label: 'Keep Local Trial',
            disabled: membershipResetting,
            onClick: () => setConfirmMembershipReset(false),
          }}
          confirm={{
            label: 'Exit Membership',
            loading: membershipResetting,
            disabled: membershipResetting,
            onClick: () => void resetLocalMembership(),
          }}
        />
      )}
    </section>
  )
}
