'use client'

import { AnimatePresence } from 'framer-motion'
import type { ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'

import actionStyles from '@/components/animata/button/action-button-sizing.module.css'
import ShiningButton from '@/components/animata/button/shining-button'
import cardActionStyles from '@/components/listings/card-actions.module.css'
import { NotificationSettings } from '@/components/notifications/notification-settings'
import { DialogActions } from '@/components/ui/dialog-actions'
import { DialogCloseButton } from '@/components/ui/dialog-close-button'
import { useContentReveal } from '@/components/ui/content-reveal'
import { FadingDialog } from '@/components/ui/fading-dialog'
import cardStyles from '@/components/velora/expandable-card.module.css'
import { Skeleton } from '@/components/ui/skeleton'
import { requestPasswordChange } from '@/lib/auth-change-password'
import { passwordRules, passwordsMatch, validSignupPassword } from '@/lib/auth-password'
import { reservedUsername, validUsername } from '@/lib/auth-username'
import { marketplaceRequest } from '@/lib/listings-api'
import { isWesternEmail } from '@/lib/marketplace-auth'

import { FinancialSettings } from './financial-settings'
import { ResalePreferences } from './resale-preferences'
import { ResalePublicIdentity } from './resale-public-identity'
import { CalendarDays, Mail, MapPin, Wallet, ScanLine, ShieldAlert, ShieldCheck } from 'lucide-react'
import { AvatarDialog, ProfileAvatar } from './profile-avatar'
import styles from './profile.module.css'
import { ProfileStatus } from './profile-status'
import {
  UwoEmailVerification,
  UwoVerificationBadge,
} from './uwo-email-verification'

const noopProfileAction = () => {}

export function ProfileAction({
  children,
  onClick,
  disabled = false,
}: {
  children: ReactNode
  onClick?: () => void
  disabled?: boolean
}) {
  return (
    <span className={`${cardStyles.actions} ${cardActionStyles.single}`}>
      <ShiningButton
        variant="red"
        desktopAppearance={true}
        showArrow={false}
        disabled={disabled}
        onClick={onClick ?? noopProfileAction}
      >
        {children}
      </ShiningButton>
    </span>
  )
}

function SettingsChange({
  disabled,
  onClick,
  variant = 'purple',
  children,
}: {
  disabled: boolean
  onClick: () => void
  variant?: 'purple' | 'outline'
  children: ReactNode
}) {
  return (
    <span className={styles.accountAction}>
      <ShiningButton
        variant={variant}
        size="compact"
        showArrow={false}
        disabled={disabled}
        onClick={onClick}
      >
        {children}
      </ShiningButton>
    </span>
  )
}

// eslint-disable-next-line complexity -- Two forms share the existing dialog and canonical rule rows.
function ChangeDialog({
  kind,
  username,
  onClose,
  onSaved,
  nextAllowedAt,
}: {
  kind: 'password' | 'username'
  username: string
  onClose: () => void
  onSaved: (username: string, next: string | null) => void
  nextAllowedAt: string | null
}) {
  const [value, setValue] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [currentPassword, setCurrentPassword] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [passwordSubmitted, setPasswordSubmitted] = useState(false)
  const submitting = useRef(false)
  const validPassword =
    Boolean(currentPassword) &&
    validSignupPassword(value) &&
    passwordsMatch(confirmation, value)
  async function savePassword() {
    if (submitting.current || passwordSubmitted || !validPassword) return
    submitting.current = true
    setSaving(true)
    setSaveError('')
    try {
      const result = await requestPasswordChange({
        currentPassword,
        password: value,
        confirmation,
      })
      if (result.passwordUpdated !== false) setPasswordSubmitted(true)
      if (result.passwordUpdated === true && result.otherSessionsRevoked)
        onClose()
      else
        setSaveError(
          result.error ||
            'Unable to confirm the password change. Check by signing in before retrying.'
        )
    } catch (reason) {
      setSaveError(
        reason instanceof Error ? reason.message : 'Unable to change password.'
      )
    } finally {
      submitting.current = false
      setSaving(false)
    }
  }
  const [cooldownBlocked, setCooldownBlocked] = useState(false)
  async function saveUsername() {
    if (submitting.current || !validUsername(value) || reservedUsername(value) || value === username || availability !== true || cooldown || cooldownBlocked || (nextAllowedAt && Date.parse(nextAllowedAt) > Date.now())) return
    submitting.current = true
    setSaving(true)
    setSaveError('')
    try {
      const result = await marketplaceRequest<{
        username: string
        next_change_allowed_at: string | null
      }>('/api/profile/username', 'POST', { username: value })
      onSaved(result.username, result.next_change_allowed_at)
      onClose()
    } catch (reason) {
      const message =
        reason instanceof Error ? reason.message : 'Unable to change username.'
      setSaveError(message)
      if (message.startsWith('You can change your username again'))
        setCooldownBlocked(true)
    } finally {
      submitting.current = false
      setSaving(false)
    }
  }
  const [availabilityResult, setAvailabilityResult] = useState<{ value: string; available: boolean } | null>(null)
  const availability = availabilityResult?.value === value ? availabilityResult.available : null
  const [availabilityError, setAvailabilityError] = useState('')
  useEffect(() => {
    let active = true
    setAvailabilityResult(null)
    setAvailabilityError('')
    if (kind !== 'username' || value === username || !validUsername(value) || reservedUsername(value))
      return undefined
    const timer = setTimeout(() => {
      marketplaceRequest<{ available: boolean }>(
        `/api/auth/username-availability?username=${encodeURIComponent(value)}`,
        'GET'
      )
        .then((data) => {
          if (active) setAvailabilityResult({ value, available: data.available })
        })
        .catch(() => {
          if (active)
            setAvailabilityError('Availability unavailable. Please try again.')
        })
    }, 300)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [kind, value, username])
  const [cooldownNow, setCooldownNow] = useState(() => Date.now())
  const cooldownDeadline = nextAllowedAt ? Date.parse(nextAllowedAt) : NaN
  useEffect(() => {
    if (kind !== 'username' || !Number.isFinite(cooldownDeadline)) return undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const update = () => {
      const currentTime = Date.now()
      setCooldownNow(currentTime)
      if (cooldownDeadline > currentTime)
        timer = setTimeout(update, Math.min(cooldownDeadline - currentTime, 2147483647))
    }
    update()
    return () => clearTimeout(timer)
  }, [kind, cooldownDeadline])
  const cooldown = Number.isFinite(cooldownDeadline) && cooldownDeadline > cooldownNow
  let availabilityLabel = 'Availability not yet confirmed'
  if (availability !== null)
    availabilityLabel = availability
      ? 'Username available (case-insensitive)'
      : 'Username unavailable (case-insensitive)'
  if (availabilityError) availabilityLabel = availabilityError
  const title = kind === 'username' ? 'Change Username' : 'Change password'
  return (
    <FadingDialog
      className={`${styles.dialog} ${actionStyles.contract} ${kind === 'username' ? styles.identityDialog : ''}`}
      aria-labelledby="profile-change-title"
      onRequestClose={() => { if (!submitting.current) onClose() }}
    >
      {kind === 'username' ? (
        <div className={styles.identityDialogHeader}>
          <h3 id="profile-change-title">{title}</h3>
          <DialogCloseButton disabled={saving} onClick={onClose} />
        </div>
      ) : (
        <h3 id="profile-change-title">{title}</h3>
      )}
      {kind === 'username' && (
        <>
          <p className={styles.caption}>Update your public identity on UU.</p>
          <div className={styles.currentIdentity}>
            <span className={styles.fieldLabel}>Current username</span>
            <p>{username || 'Not claimed'}</p>
          </div>
        </>
      )}
      {kind === 'password' && (
        <label className={styles.field}>
          Current password
          <input
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
          />
        </label>
      )}
      {kind === 'username' ? (
        <label className={styles.field}>
          New username
          <span className={styles.usernameInput}>
            <span aria-hidden="true">@</span>
            <input
              type="text"
              value={value}
              autoComplete="username"
              maxLength={20}
              placeholder="Enter new username"
              disabled={saving}
              onChange={(event) => setValue(event.target.value)}
            />
            <span className={styles.usernameCount}>{value.length}/20</span>
          </span>
        </label>
      ) : (
        <label className={styles.field}>
          New password
          <input
            type="password"
            value={value}
            autoComplete="new-password"
            onChange={(event) => setValue(event.target.value)}
          />
        </label>
      )}
      {kind === 'password' && (
        <>
          <ul className={styles.rules}>
            {passwordRules.map((rule) => (
              <li key={rule.label} data-met={rule.test(value) || undefined}>
                {rule.label}
              </li>
            ))}
          </ul>
          <label className={styles.field}>
            Confirm new password
            <input
              type="password"
              autoComplete="new-password"
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
            />
          </label>
          {confirmation && passwordsMatch(value, confirmation) && (
            <p className={styles.valid}>Passwords match.</p>
          )}
          {confirmation && !passwordsMatch(value, confirmation) && (
            <p className={styles.error}>Passwords do not match.</p>
          )}
        </>
      )}
      {kind === 'username' && (
        <>
          <ul className={`${styles.rules} ${styles.identityRules}`}>
            <li
              data-met={(value.length >= 3 && value.length <= 20) || undefined}
            >
              3-20 characters
            </li>
            <li data-met={/^[A-Za-z0-9_]+$/.test(value) || undefined}>
              Letters, numbers, underscore only
            </li>
            <li
              data-met={
                (Boolean(value) && !reservedUsername(value)) || undefined
              }
            >
              Not a reserved name
            </li>
            <li data-met={availability === true || undefined}>
              {availabilityLabel}
            </li>
          </ul>
          <p className={styles.notice}>
            <strong>Username change limit</strong><br />
            {cooldown && nextAllowedAt
              ? `Username changes available ${new Date(
                  nextAllowedAt
                ).toLocaleDateString('en-US')}`
              : 'Username changes are subject to the marketplace cooldown.'}
          </p>
        </>
      )}
      {kind === 'password' && (
        <p className={styles.notice} role="status">
          Enter your current password to confirm this change.
        </p>
      )}
      {saveError && (
        <p className={styles.error} role="alert">
          {saveError}
        </p>
      )}
      {kind === 'username' ? (
        <div className={styles.identitySave}>
          <ShiningButton
            variant="purple"
            widthMode="full"
            disabled={saving || cooldown || cooldownBlocked || !validUsername(value) || reservedUsername(value) || value === username || availability !== true}
            loading={saving}
            onClick={() => void saveUsername()}
          >
            {saving ? 'Saving...' : 'Save Username'}
          </ShiningButton>
        </div>
      ) : (
      <DialogActions>
        <span>
          <ShiningButton
            variant="red"
            size="compact"
            showArrow={false}
            disabled={saving}
            onClick={onClose}
          >
            Cancel
          </ShiningButton>
        </span>
        <span>
          <ShiningButton
            variant="green"
            size="compact"
            showArrow={false}
            disabled={
              saving || !validPassword || passwordSubmitted
            }
            loading={saving}
            onClick={() => {
              void savePassword()
            }}
          >
            {saving ? 'Saving...' : 'Save'}
          </ShiningButton>
        </span>
      </DialogActions>
      )}
    </FadingDialog>
  )
}

// eslint-disable-next-line complexity -- Each known account row preserves its geometry during pending, resolved and settings states.
export function ProfileOverview({
  showHeading = true,
  onUsername,
  settings = false,
  resaleSettings = false,
  sessionAction,
  avatarImage,
  onAvatarSave,
  onAccountSettings,
  onFinancialSettings,
  financialFocusToken = 0,
}: {
  settings?: boolean
  resaleSettings?: boolean
  sessionAction?: ReactNode
  avatarImage?: string
  onAvatarSave: (file: File) => Promise<void> | void
  onAccountSettings?: () => void
  onFinancialSettings?: () => void
  financialFocusToken?: number
  showHeading?: boolean
  onUsername?: (username: string | null) => void
}) {
  const [account, setAccount] = useState<{
    username: string | null
    email: string
    emailVerified: boolean
    createdAt: string
    nextUsernameChangeAt: string | null
  } | null>(null)
  const [error, setError] = useState('')
  const unavailable = 'Unavailable'
  const loading = !account && !error
  const reveal = useContentReveal(loading)
  const [dialog, setDialog] = useState<
    'avatar' | 'password' | 'username' | null
  >(null)
  useEffect(() => {
    let active = true
    marketplaceRequest<{
      username: string | null
      email: string
      emailVerified: boolean
      createdAt: string
      nextUsernameChangeAt: string | null
    }>('/api/profile/account', 'GET')
      .then((data) => {
        if (active) {
          setAccount(data)
          onUsername?.(data.username)
        }
      })
      .catch((reason) => {
        if (active)
          setError(
            reason instanceof Error
              ? reason.message
              : 'Unable to load account information.'
          )
      })
    return () => {
      active = false
    }
  }, [onUsername])
  return (
    <>
      <section
        className={`${reveal} ${styles.overview} ${settings ? styles.systemSettings : resaleSettings ? `${styles.resaleSettingsGrid} ${styles.settings}` : `${styles.panel} ${styles.profileSummaryAccount}`} ${actionStyles.contract}`}
        aria-label={settings ? 'Settings' : resaleSettings ? 'Resale Settings' : 'Overview'}
        aria-busy={loading}
        data-profile-account="true"
        data-account-surface={settings ? 'system' : resaleSettings ? 'resale' : 'overview'}
      >
        {error && <p className={styles.error} role="alert">{error}</p>}
        {settings ? (
          <div className={styles.systemGrid}>
            <div className={styles.systemColumn}>
              <section className={styles.panel} aria-label="Account & Security">
                <header className={styles.panelHeader}><h3>Account &amp; Security</h3></header>
                {!resaleSettings && (
                  <>
                    <div className={styles.accountRow}>
                      <div>
                        <span className={styles.fieldLabel}>Account email</span>
                        {loading ? (
                          <Skeleton className={styles.emailSkeleton} />
                        ) : (
                          <p>{account?.email ?? unavailable}</p>
                        )}
                      </div>

                      {account && (isWesternEmail(account.email) ? (
                        <span className={styles.emailStatus}>
                          <UwoVerificationBadge />
                        </span>
                      ) : (
                        <ProfileStatus tone={account.emailVerified ? 'success' : 'warning'}>
                          {account.emailVerified ? 'Verified' : 'Not verified'}
                        </ProfileStatus>
                      ))}
                    </div>
                    <div className={styles.accountRow}>
                      <div>
                        <span className={styles.fieldLabel}>Member since</span>
                        {loading ? (
                          <Skeleton className={styles.identitySkeleton} />
                        ) : (
                          <p>
                            {account?.createdAt
                              ? new Date(account.createdAt).toLocaleDateString(
                                  'en-US',
                                  {
                                    month: 'long',
                                    year: 'numeric',
                                  }
                                )
                              : unavailable}
                          </p>
                        )}
                      </div>
                    </div>
                  </>
                )}
                {settings && (
                  <>
                    {account && isWesternEmail(account.email) && (
                      <UwoEmailVerification />
                    )}
                    <div className={styles.accountRow}>
                      <div>
                        <span className={styles.fieldLabel}>Password</span>
                        <p aria-label="Password hidden">{'\u2022'.repeat(8)}</p>
                      </div>
                      {loading ? (
                        <Skeleton className={styles.actionSkeleton} />
                      ) : (
                        <SettingsChange
                          disabled={!account}
                          onClick={() => setDialog('password')}
                        >
                          Change password
                        </SettingsChange>
                      )}
                    </div>
                  </>
                )}
              </section>
              <div className={`${styles.panel} ${styles.systemNotifications}`}><NotificationSettings /></div>
            </div>
            <div className={styles.systemColumn}>
              <div className={`${styles.panel} ${styles.systemFinance}`}>
                <FinancialSettings
                  settings={settings}
                  focusToken={financialFocusToken}
                  onManage={onFinancialSettings}
                />
              </div>
              <section className={styles.panel} aria-label="Session">
                <header className={styles.panelHeader}><h3>Session</h3></header>
                {settings && (
                  <div className={`${styles.accountRow} ${styles.sessionRow}`}>
                    <div>
                      <span className={styles.fieldLabel}>Sign out</span>
                    </div>
                    {loading ? (
                      <Skeleton className={styles.actionSkeleton} />
                    ) : (
                      sessionAction
                    )}
                  </div>
                )}
              </section>
            </div>
          </div>
        ) : (
          <>
            <div className={resaleSettings ? styles.resaleIdentityColumn : undefined}>
            <section className={resaleSettings ? `${styles.panel} ${styles.settings}` : styles.profileIdentityGrid} aria-label={resaleSettings ? 'Resale Profile' : 'Overview'}>
              {(showHeading || !resaleSettings) && (
                <header className={styles.panelHeader}>
                  <h3>{resaleSettings ? 'Resale Profile' : 'Account Overview'}</h3>
                  {!resaleSettings && (
                    <button
                      type="button"
                      className={styles.overviewSettingsLink}
                      disabled={loading || !account || !onAccountSettings}
                      onClick={() => onAccountSettings?.()}
                    >
                      Go to Settings<span aria-hidden="true">↗</span>
                    </button>
                  )}
                </header>
              )}
              {resaleSettings && (
                <>
                  <div className={styles.accountRow} data-profile-avatar-row="true">
                    <div className={styles.avatarIdentity}>
                      {loading ? (
                        <Skeleton
                          style={{
                            width: 'var(--resale-profile-avatar-size)',
                            height: 'var(--resale-profile-avatar-size)',
                            borderRadius: '50%',
                          }}
                          aria-label="Loading profile avatar"
                        />
                      ) : (
                        <ProfileAvatar
                          username={account?.username ?? 'User'}
                          image={avatarImage}
                        />
                      )}
                      <div className={styles.avatarDetails}>
                        <span className={styles.fieldLabel}>Avatar</span>
                        {!loading && (
                          <ProfileStatus tone={avatarImage ? 'success' : 'warning'}>
                            {avatarImage ? 'Photo set' : 'Not set up'}
                          </ProfileStatus>
                        )}
                      </div>
                    </div>
                    {resaleSettings && (
                      <SettingsChange
                        disabled={loading || !account}
                        onClick={() => setDialog('avatar')}
                        variant={avatarImage ? 'outline' : 'purple'}
                      >
                        Edit Avatar
                      </SettingsChange>
                    )}
                  </div>
                  <div className={styles.accountRow}>
                    <div>
                      <span className={styles.fieldLabel}>Username</span>
                      {loading ? (
                        <Skeleton className={styles.identitySkeleton} />
                      ) : (
                        <p>
                          {account ? account.username ?? 'Not claimed' : unavailable}
                        </p>
                      )}
                    </div>
                    {resaleSettings &&
                      (loading ? (
                        <Skeleton className={styles.actionSkeleton} />
                      ) : (
                        <SettingsChange
                          disabled={!account}
                          onClick={() => setDialog('username')}
                        >
                          Change username
                        </SettingsChange>
                      ))}
                  </div>
                  <ResalePublicIdentity />
                </>
              )}
              {!resaleSettings && (
                <>
                  <div className={`${styles.accountRow} ${styles.profileOverviewRow}`}>
                    <Mail size={20} aria-hidden="true" />
                    <div>
                      <span className={styles.fieldLabel}>Account email</span>
                      {loading ? (
                        <Skeleton className={styles.emailSkeleton} />
                      ) : (
                        <p>{account?.email ?? unavailable}</p>
                      )}
                    </div>
                  </div>
                  <div className={`${styles.accountRow} ${styles.profileOverviewRow}`}>
                    <ShieldCheck size={20} aria-hidden="true" />
                    <div>
                      <span className={styles.fieldLabel}>{account && isWesternEmail(account.email) ? 'UWO email verification' : 'Email verification'}</span>
                      {loading ? (
                        <Skeleton className={styles.identitySkeleton} />
                      ) : account ? (
                        <div className={styles.profileVerificationStates}>
                          <ProfileStatus tone={account.emailVerified ? 'success' : 'warning'}>
                            {account.emailVerified ? 'Verified' : 'Not verified'}
                          </ProfileStatus>
                        </div>
                      ) : (
                        <p>{unavailable}</p>
                      )}
                    </div>
                  </div>
                  <div className={`${styles.accountRow} ${styles.profileOverviewRow}`}>
                    <CalendarDays size={20} aria-hidden="true" />
                    <div>
                      <span className={styles.fieldLabel}>Member since</span>
                      {loading ? (
                        <Skeleton className={styles.identitySkeleton} />
                      ) : (
                        <p>
                          {account?.createdAt
                            ? new Date(account.createdAt).toLocaleDateString(
                                'en-US',
                                {
                                  month: 'long',
                                  year: 'numeric',
                                }
                              )
                            : unavailable}
                        </p>
                      )}
                    </div>
                  </div>
                </>
              )}
            </section>
            {resaleSettings && (
              <section className={`${styles.panel} ${styles.resaleAbout}`} aria-label="About Resale">
                <header className={styles.panelHeader}><h3>About Resale</h3></header>
                <p>Trade confidently. Stay safe.</p>
                {[
                  { Icon: MapPin, title: 'Meet safely', text: 'Choose a public, well-lit location. Inspect the item before completing an in-person payment.' },
                  { Icon: Wallet, title: 'Protect your money', text: 'Avoid advance transfers to unfamiliar sellers. Verify incoming Interac deposits directly with your bank, not screenshots.' },
                  { Icon: ScanLine, title: 'Secure exchange verification', text: 'Use UU order confirmation and handoff verification at the actual exchange. Never share or redeem a handoff code before the exchange.' },
                  { Icon: ShieldAlert, title: 'Keep your transaction protected', text: 'Keep agreements and communication in UU. Report suspicious activity and never share passwords or banking credentials.' },
                ].map(({ Icon, title, text }) => (
                  <div className={styles.resaleSafetyRow} key={title}>
                    <Icon size={20} aria-hidden="true" />
                    <div><h4>{title}</h4><p>{text}</p></div>
                  </div>
                ))}
              </section>
            )}
            </div>
            {resaleSettings ? (
              <ResalePreferences onManagePayment={onFinancialSettings} />
            ) : (
              <div className={styles.profileFinance}>
                <FinancialSettings settings={false} onManage={onFinancialSettings} />
              </div>
            )}
          </>
        )}
        <AnimatePresence>
          {resaleSettings && dialog === 'avatar' && (
            <AvatarDialog
              username={account?.username ?? 'User'}
              image={avatarImage}
              onClose={() => setDialog(null)}
              onSave={onAvatarSave}
            />
          )}
          {((settings && dialog === 'password') || (resaleSettings && dialog === 'username')) && (
            <ChangeDialog
              kind={dialog}
              nextAllowedAt={account?.nextUsernameChangeAt ?? null}
              username={account?.username ?? ''}
              onClose={() => setDialog(null)}
              onSaved={(name, next) => {
                setAccount((current) =>
                  current
                    ? { ...current, username: name, nextUsernameChangeAt: next }
                    : current
                )
                onUsername?.(name)
              }}
            />
          )}
        </AnimatePresence>
      </section>
    </>
  )
}
