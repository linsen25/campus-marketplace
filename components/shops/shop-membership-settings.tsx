import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/router'

import ShiningButton from '@/components/animata/button/shining-button'
import PricingCard from '@/components/pricing-card'
import { FadingDialog } from '@/components/ui/fading-dialog'
import { useOwnShopProfile } from '@/hooks/use-own-shop-profile'
import { invalidatePublicShopRead } from '@/hooks/use-public-shop-read'
import { validUsername } from '@/lib/auth-username'
import { shopIdentityError, shopPath } from '@/lib/shop-presentation'
import type { ShopIdentity } from '@/lib/shop-presentation'
import type { ShopMembership } from '@/types/shop-membership'

import { demoShopIdentity, lunaStudioDemo } from './shop-demo-data'
import { ShopInitialSetupModal } from './shop-initial-setup-modal'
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

/** Shop Settings presents server-derived membership and Shop data. */
export function ShopMembershipSettings({
  membership,
  membershipStatus,
  onSetupRequested,
  demo = false,
}: {
  membership: ShopMembership | null
  membershipStatus: 'loading' | 'ready' | 'anonymous' | 'ineligible' | 'error'
  onSetupRequested?: () => void
  /** Explicit, development-only data is injected by the Home shell. */
  demo?: boolean
}) {
  const profile = useOwnShopProfile(!demo)
  const router = useRouter()
  const [logoFailed, setLogoFailed] = useState(false)
  const [changeOpen, setChangeOpen] = useState(false)
  const [previewNotice, setPreviewNotice] = useState('')
  const [editOpen, setEditOpen] = useState(false)
  const [demoPreview, setDemoPreview] = useState<ShopIdentity | null>(null)
  const [demoAbout, setDemoAbout] = useState<string | null>(null)
  const [canceling, setCanceling] = useState(false)
  const [billingNotice, setBillingNotice] = useState('')
  const [changeScrolling, setChangeScrolling] = useState(false)
  const [storeUsername, setStoreUsername] = useState<string | null>(null)
  useEffect(() => setLogoFailed(false), [profile.shop?.logoPath, storeUsername])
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
  const membershipPending = !demo && membershipStatus === 'loading'
  const membershipFailed = !demo && membershipStatus === 'error'
  const profilePending = !demo && profile.status === 'loading'
  const loadingValue = () => (
    <span className={styles.valueSkeleton} role="status" aria-label="Loading" />
  )
  const membershipValue = (value: string) =>
    membershipPending
      ? loadingValue()
      : membershipFailed
      ? 'Unable to load'
      : value
  const shopValue = (value: string) => (profilePending ? loadingValue() : value)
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

  const uploadShopLogo = async (file: File) => {
    if (
      !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
      file.size < 1 ||
      file.size > 3145728
    ) throw new Error('Choose one JPEG, PNG, or WebP logo up to 3 MB.')
    const version = profile.shop?.logoPath?.match(
      /([0-9a-f-]{36})\.webp$/i
    )?.[1]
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
      throw new Error(body?.error || 'Unable to save Shop Logo. Please retry.')
    await profile.refresh()
    if (storeUsername) invalidatePublicShopRead(storeUsername)
  }

  const openEditor = () => {
    if (!demo && (profile.status !== 'ready' || !profile.shop || !profile.etag))
      return
    setEditOpen(true)
  }

  const saveEditor = async (values: {
    name: string
    category: string
    description: string
    about: string | null
    tags: string[]
    logo: File | null
  }) => {
    const next: ShopIdentity = {
      shopName: values.name.trim(),
      category: values.category,
      description: values.description.trim(),
    }
    const validationError = shopIdentityError(next)
    if (validationError) throw new Error(validationError)
    if ((values.about ?? '').length > 400)
      throw new Error('About must be 400 characters or fewer.')
    if (demo) {
      setDemoPreview(next)
      setDemoAbout(values.about)
      setEditOpen(false)
      return
    }
    if (profile.status !== 'ready' || !profile.shop || !profile.etag)
      throw new Error('Shop profile unavailable. Reopen Settings to retry.')
    await profile.save({ ...next, about: values.about, tags: values.tags }, profile.etag)
    if (values.logo) {
      try {
        await uploadShopLogo(values.logo)
      } catch (error) {
        throw new Error(
          `Shop details saved, but the logo failed: ${error instanceof Error ? error.message : 'Please retry.'}`
        )
      }
    }
    if (storeUsername) invalidatePublicShopRead(storeUsername)
    setEditOpen(false)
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
            <dd>{shopValue(shopName)}</dd>
          </div>
          <div>
            <dt>Current Plan</dt>
            <dd>{membershipValue(summary.plan)}</dd>
          </div>
          <div>
            <dt>Membership Status</dt>
            <dd>{membershipValue(summary.status)}</dd>
          </div>
          <div>
            <dt>Start Date</dt>
            <dd>{membershipValue(displayDate(summary.start))}</dd>
          </div>
          <div>
            <dt>Term End Date</dt>
            <dd>{membershipValue(displayDate(summary.end))}</dd>
          </div>
          <div>
            <dt>Membership Duration</dt>
            <dd>{membershipValue(elapsedMembership(summary.start))}</dd>
          </div>
          <div>
            <dt>Billing Cycle</dt>
            <dd>{membershipValue(summary.billing)}</dd>
          </div>
          <div>
            <dt>Renewal Status</dt>
            <dd>{membershipValue(summary.renewal)}</dd>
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
            disabled={membershipPending || membershipFailed}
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
          {profilePending ? (
            <span
              className={styles.logoSkeleton}
              role="status"
              aria-label="Loading Shop Logo"
            />
          ) : profile.status === 'ready' &&
            profile.shop?.logoPath &&
            storeUsername &&
            !logoFailed ? (
            // eslint-disable-next-line @next/next/no-img-element -- Controlled no-store image endpoint backed by private Shop logo storage.
            <img
              className={styles.logoPlaceholder}
              src={`/api/shop/logo-image/${encodeURIComponent(storeUsername)}`}
              alt={`${shopName} Shop Logo`}
              onError={() => setLogoFailed(true)}
              style={{ objectFit: 'cover' }}
            />
          ) : (
            <div
              className={styles.logoPlaceholder}
              aria-label="Shop Logo unavailable"
            >
              <span aria-hidden="true">
                {shopName.slice(0, 1).toUpperCase() || 'S'}
              </span>
            </div>
          )}
          <div>
            <h3>Shop Avatar / Logo</h3>
            <p>
              {shopValue(
                profile.status === 'ready' && profile.shop?.logoPath
                  ? 'A private Shop Logo is configured.'
                  : profile.status === 'absent'
                  ? 'No Shop Logo yet.'
                  : 'Unable to load'
              )}
            </p>
          </div>
        </div>
        <dl className={styles.rows}>
          <div>
            <dt>Shop Name</dt>
            <dd>{shopValue(shopName)}</dd>
          </div>
          <div>
            <dt>Category</dt>
            <dd>
              {profilePending
                ? loadingValue()
                : demo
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
            <dt>Shop Tags</dt>
            <dd>
              {profilePending ? (
                loadingValue()
              ) : !demo &&
                profile.status === 'ready' &&
                profile.shop?.tags?.length ? (
                <span className={styles.shopTags}>
                  {profile.shop.tags.slice(0, 3).map((tag) => (
                    <span key={tag} className={styles.shopTag}>
                      {tag}
                    </span>
                  ))}
                </span>
              ) : (
                'Not set'
              )}
            </dd>
          </div>
          <div>
            <dt>Description</dt>
            <dd>
              {profilePending
                ? loadingValue()
                : demo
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
              {profilePending
                ? loadingValue()
                : demo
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
              {profilePending
                ? loadingValue()
                : storeUrl ||
                  (profile.status === 'absent'
                    ? 'Not set'
                    : profile.status === 'loading'
                    ? 'Loading...'
                    : 'Unavailable')}
            </dd>
          </div>
          <div>
            <dt>About Your Shop (Optional)</dt>
            <dd>
              {profilePending
                ? loadingValue()
                : demo
                ? demoAbout || 'Not set'
                : profile.status === 'ready'
                ? profile.shop?.about || 'Not set'
                : profile.status === 'absent'
                ? 'Not set'
                : profile.status === 'loading'
                ? 'Loading...'
                : 'Unable to load'}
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
                onClick={() => {
                  void router.push(shopPath(storeUsername!))
                }}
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
        <p className={styles.actionNote}>
          {demo
            ? 'Local preview only. Changes will not be saved to your account.'
            : 'Manage your Shop name, category, and public description.'}
        </p>
        {storeUrlNotice && (
          <p className={styles.actionNote}>{storeUrlNotice}</p>
        )}
      </section>

      {editOpen && (
        <ShopInitialSetupModal
          mode="edit"
          onClose={() => setEditOpen(false)}
          onCreated={() => setEditOpen(false)}
          onSave={saveEditor}
          showTags={!demo}
          emailVerified={demo}
          uwoVerified={false}
          membershipTier={
            membership?.effectiveTier === 'plus' ||
            membership?.effectiveTier === 'pro'
              ? membership.effectiveTier
              : null
          }
          initial={{
            name: demo
              ? demoPreview?.shopName || demoShopIdentity.shopName
              : profile.shop?.name || '',
            category: demo
              ? demoPreview?.category || lunaStudioDemo.category
              : profile.shop?.category || '',
            description: demo
              ? demoPreview?.description || lunaStudioDemo.about
              : profile.shop?.description || '',
            about: demo ? demoAbout : profile.shop?.about ?? null,
            tags: demo ? [] : profile.shop?.tags ?? [],
            imageUrl:
              !demo && storeUsername && profile.shop?.logoPath
                ? `/api/shop/logo-image/${encodeURIComponent(storeUsername)}`
                : undefined,
          }}
        />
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
    </section>
  )
}
