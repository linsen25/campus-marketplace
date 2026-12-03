import {
  CheckIcon,
  CircleIcon,
  EyeIcon,
  EyeOffIcon,
  MailIcon,
  ShieldCheckIcon,
  UserRoundIcon,
  X,
} from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import type {
  FocusEvent,
  FormEvent,
  KeyboardEvent,
  ReactNode,
  RefObject,
} from 'react'
import { useEffect, useId, useRef, useState } from 'react'

import ShiningButton from '@/components/animata/button/shining-button'
import { useUsernameAvailability } from '@/components/auth/use-username-availability'
import HoldButton from '@/components/react-bits/hold-button/hold-button'
import { StatefulButton } from '@/components/velora/stateful-button'
import {
  passwordRules as RULES,
  validSignupPassword,
} from '@/lib/auth-password'
import { pendingSignupUnavailableMessage } from '@/lib/auth-pending'
import {
  usernameInvalidMessage,
  usernameTakenMessage,
  usernameReservedMessage,
  reservedUsername,
  validUsername,
} from '@/lib/auth-username'
import { marketplaceRequest } from '@/lib/listings-api'
import { isValidEmail } from '@/lib/marketplace-auth'

import styles from './auth-signup-card.module.css'

const standards = [
  [
    'Marketplace relevance',
    'Listings must relate to buying, selling, giving away, or exchanging appropriate goods within the Western community. No spam or unrelated promotion.',
  ],
  [
    'Sexual or explicit content',
    'Pornographic, sexually explicit, or sexually exploitative content is prohibited.',
  ],
  [
    'Violence and dangerous goods',
    'No threats, promotion of violence, weapons, or prohibited dangerous goods.',
  ],
  [
    'Drugs and controlled substances',
    'No illegal or recreational drugs, prohibited controlled substances, or prohibited drug-related goods.',
  ],
  [
    'Fraud and prohibited goods',
    'No scams, stolen or counterfeit goods, deliberately misleading listings, or attempts to bypass marketplace safeguards.',
  ],
  [
    'Respect and privacy',
    'No harassment, hate, threats, doxxing, or publishing another person’s private information without permission.',
  ],
  [
    'Enforcement',
    'Violating content may be removed and accounts may be restricted where appropriate.',
  ],
]

const modeCopy = {
  signin: {
    title: 'Welcome back',
    subtitle: 'Log in with your UU account.',
    submit: 'Log in',
    action: 'sign-in',
    minLength: undefined,
  },
  signup: {
    title: 'Create your account',
    subtitle: 'Join the Western community marketplace.',
    submit: 'Create account',
    action: 'verify-signup',
    minLength: 8,
  },
  recovery: {
    title: 'Reset your password',
    subtitle: 'Request a code to choose a new password.',
    submit: 'Save password',
    action: 'reset-password',
    minLength: 8,
  },
}

const signupPasswordErrors = new Set([
  'Password does not meet the required security rules.',
  'Your password must meet all four requirements.',
  'Password must meet all requirements.',
])

type SignupField = 'email' | 'username' | 'password' | 'agreement' | 'code'
type SignupIssue = { field: SignupField; message: string }

function getSignupIssues({
  email,
  username,
  password,
  agreement,
  sent,
  code,
  availability,
}: {
  email: string
  username: string
  password: string
  agreement: boolean
  sent: boolean
  code: string
  availability: { state: string; message?: string }
}): SignupIssue[] {
  const issues: SignupIssue[] = []
  if (!isValidEmail(email))
    issues.push({ field: 'email', message: 'Use a valid email address.' })
  if (!validUsername(username))
    issues.push({
      field: 'username',
      message: username ? usernameInvalidMessage : 'Choose a username.',
    })
  else if (reservedUsername(username))
    issues.push({ field: 'username', message: usernameReservedMessage })
  else if (!sent && availability.state !== 'available')
    issues.push({
      field: 'username',
      message: availability.message || 'Check that your username is available.',
    })
  if (!validSignupPassword(password))
    issues.push({ field: 'password', message: 'Password must meet all requirements.' })
  // Agreement is required by sendCode, so resolve it before asking for a code.
  if (!agreement)
    issues.push({ field: 'agreement', message: 'Agree to the Marketplace rules.' })
  if (!sent || !/^\d{6,10}$/.test(code.trim()))
    issues.push({ field: 'code', message: 'Send a verification code and enter it.' })
  return issues
}

function getPasswordFeedback(
  mode: keyof typeof modeCopy,
  password: string,
  attempted: boolean,
  id: string
) {
  const invalid =
    mode === 'signup' && attempted && !validSignupPassword(password)
  const describedBy =
    mode === 'signin'
      ? undefined
      : `${id}-rules${invalid ? ` ${id}-password-error` : ''}`
  return { invalid: invalid || undefined, describedBy }
}

function getModePresentation(
  switching: boolean,
  busy: string,
  reduced: boolean | null
) {
  return {
    disabled: Boolean(busy) || switching,
    phase: switching ? 'hidden' : 'visible',
    variants: {
      visible: {
        opacity: 1,
        transition: { duration: reduced ? 0 : 0.18, ease: 'easeOut' as const },
      },
      hidden: {
        opacity: 0,
        transition: { duration: reduced ? 0 : 0.14, ease: 'easeOut' as const },
      },
    },
  }
}

function FieldHelp({
  active,
  id,
  children,
}: {
  active: boolean
  id: string
  children: ReactNode
}) {
  const reduced = useReducedMotion()
  const duration = active ? 0.2 : 0.14
  return (
    <motion.div
      id={id}
      className={styles.contextHelp}
      aria-hidden={!active}
      data-help-open={active ? '' : undefined}
      initial={false}
      animate={{
        height: active ? 'auto' : 0,
        opacity: active ? 1 : 0,
        marginTop: active ? 0 : -8,
      }}
      transition={{
        duration: reduced ? 0 : duration,
        ease: 'easeOut',
      }}
    >
      <div className={styles.contextContent}>{children}</div>
    </motion.div>
  )
}

function UsernameHelp({ value }: { value: string }) {
  const rules = [
    { label: '3–20 characters', met: value.length >= 3 && value.length <= 20 },
    {
      label: 'Letters, numbers, and underscores only.',
      met: /^[A-Za-z0-9_]+$/.test(value),
    },
  ]
  return (
    <ul className={styles.usernameRules} aria-live="polite">
      {rules.map((rule) => (
        <li key={rule.label} className={rule.met ? styles.met : undefined}>
          {rule.met ? (
            <CheckIcon aria-hidden={true} />
          ) : (
            <CircleIcon aria-hidden={true} />
          )}
          {rule.label}
          <span className={styles.srOnly}>
            {rule.met ? ' (satisfied)' : ' (not yet met)'}
          </span>
        </li>
      ))}
    </ul>
  )
}

function UsernameField({
  visible,
  id,
  value,
  disabled,
  active,
  onChange,
  availability,
  error,
  suppressErrors,
}: {
  visible: boolean
  id: string
  value: string
  disabled: boolean
  active: boolean
  onChange: (value: string) => void
  availability: { state: string; message?: string }
  error?: string
  suppressErrors: boolean
}) {
  if (!visible) return null
  return (
    <div className={styles.field} data-help-field="username">
      <label htmlFor="signup-username">Username</label>
      <div className={styles.usernameInput}>
        <input
          className={styles.input}
          id="signup-username"
          name="signup-username"
          autoComplete="section-signup username"
          value={value}
          disabled={disabled}
          aria-describedby={`${id}-username-help${error ? ` ${id}-username-error` : ''}`}
          aria-invalid={Boolean(error) || undefined}
          onChange={(event) => onChange(event.target.value)}
        />
        <UserRoundIcon className={styles.inputIcon} aria-hidden={true} />
      </div>
      <FieldHelp id={`${id}-username-help`} active={active}>
        <UsernameHelp value={value} />
        {!suppressErrors && value && !validUsername(value) && (
          <p className={styles.error}>{usernameInvalidMessage}</p>
        )}
        {availability.message && !error && (!suppressErrors || availability.state === 'available') && (
          <p
            role="status"
            className={
              availability.state === 'available' ? styles.status : styles.helper
            }
          >
            {availability.message}
          </p>
        )}
      </FieldHelp>
      {error && (
        <p id={`${id}-username-error`} role="alert" data-signup-error="username" className={styles.error}>
          {error}
        </p>
      )}
    </div>
  )
}

type HelpField = 'password' | 'username'

function focusedHelpField(target: EventTarget, current: HelpField | null) {
  const field = (target as HTMLElement).closest<HTMLElement>(
    '[data-help-field]'
  )
  if (field) return field.dataset.helpField as HelpField
  // Only another primary input changes context. Action-button focus must not
  // move the Hold Button out from under the pointer during its gesture.
  return (target as HTMLElement).tagName === 'INPUT' ? null : current
}

function signupUsername(mode: keyof typeof modeCopy, username: string) {
  return mode === 'signup' ? { username } : {}
}

function sendCodeLabel(sent: boolean, cooldown: number, busy: string) {
  if (busy === 'send') return 'Sending…'
  if (cooldown > 0) return `Resend in ${cooldown}s`
  return sent ? 'Resend code' : 'Send code'
}

function sendCodeDisabled(switching: boolean, busy: string, cooldown: number) {
  return switching || busy === 'submit' || cooldown > 0
}

function AuthModeTabs({
  mode,
  busy,
  switching,
  onSelect,
}: {
  mode: keyof typeof modeCopy
  busy: string
  switching: boolean
  onSelect: (mode: 'signin' | 'signup') => void
}) {
  const tabs = ['signin', 'signup'] as const
  const active = mode === 'signup' ? 'signup' : 'signin'
  const select = (next: 'signin' | 'signup') => {
    if (!busy && !switching && next !== active) onSelect(next)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = tabs.indexOf(active)
    let next = current
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown')
      next = (current + 1) % tabs.length
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp')
      next = (current - 1 + tabs.length) % tabs.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = tabs.length - 1
    else return
    event.preventDefault()
    const target =
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[
        next
      ]
    target?.focus()
  }
  return (
    <nav className={styles.modeTabs} aria-label="Authentication mode">
      <div role="tablist" className={styles.modeTabList} onKeyDown={onKeyDown}>
        {tabs.map((tab) => {
          const selected = tab === active
          return (
            <button
              key={tab}
              type="button"
              role="tab"
              className={styles.modeTab}
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              disabled={Boolean(busy) || switching}
              onClick={() => select(tab)}
            >
              {tab === 'signin' ? 'Log in' : 'Sign up'}
            </button>
          )
        })}
      </div>
    </nav>
  )
}

function AuthSubmit({
  mode,
  disabled,
  busy,
  label,
  form,
}: {
  mode: keyof typeof modeCopy
  disabled: boolean
  busy: string
  label: string
  form: RefObject<HTMLFormElement>
}) {
  if (mode === 'signup')
    return (
      <HoldButton
        className={styles.holdSubmit}
        disabled={disabled}
        holdTime={1000}
        doneLabel="Create account"
        onHold={() => form.current?.requestSubmit()}
      >
        Hold to create account
      </HoldButton>
    )
  if (mode === 'signin')
    return (
      <div className={styles.loginAction}>
        <ShiningButton
          variant="purple"
          desktopAppearance={true}
          loading={busy === 'submit'}
          disabled={disabled}
          onClick={() => form.current?.requestSubmit()}
        >
          Log in
        </ShiningButton>
      </div>
    )
  return (
    <button type="submit" className={styles.primary} disabled={disabled}>
      {busy === 'submit' ? 'Please wait…' : label}
    </button>
  )
}

function CommunityStandards({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  return (
    <dialog
      ref={ref}
      className={styles.dialog}
      aria-labelledby="community-standards-title"
      onCancel={(event) => {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }}
      onKeyDownCapture={(event) => {
        event.stopPropagation()
        if (event.key === 'Tab') {
          event.preventDefault()
          ref.current?.querySelector('button')?.focus()
        }
      }}
    >
      <section className={styles.standards}>
        <h2 id="community-standards-title">
          Usual & Unusual Community Standards
        </h2>
        {standards.map(([title, copy]) => (
          <div key={title}>
            <h3>{title}</h3>
            <p>{copy}</p>
          </div>
        ))}
        <button type="button" className={styles.primary} onClick={onClose}>
          Back to sign up
        </button>
      </section>
    </dialog>
  )
}

// Adapted from the user's Velora AuthSignupCard source. Retains its header/card/
// field structure, reveal control, progress bars, checklist and agreement row.
// eslint-disable-next-line complexity -- Existing multi-mode form and local readiness feedback share controlled field state.
export function AuthSignupCard({
  initialMode,
  onClose,
  onAuthenticated,
  initialError = '',
}: {
  initialMode: 'signin' | 'signup'
  onClose: () => void
  onAuthenticated: (mode: keyof typeof modeCopy) => Promise<void>
  initialError?: string
}) {
  const id = useId()
  const [mode, setMode] = useState<'recovery' | 'signin' | 'signup'>(
    initialMode
  )
  const [requestedMode, setRequestedMode] = useState(mode)
  const fieldPrefix = { signin: 'login', signup: 'signup', recovery: id }[mode]
  const switching = requestedMode !== mode
  const reduced = useReducedMotion()
  const [email, setEmail] = useState('')
  const [username, setUsername] = useState('')
  const [activeHelpField, setActiveHelpField] = useState<HelpField | null>(null)
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [agreement, setAgreement] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [sentEmail, setSentEmail] = useState('')
  const [resumable, setResumable] = useState(false)
  const recoveryProbe = useRef(0)
  useEffect(() => {
    const generation = ++recoveryProbe.current
    let cancelled = false
    setResumable(false)
    if (mode === 'signup')
      marketplaceRequest<{ resumable: boolean }>(
        '/api/auth/pending-signup-state',
        'GET'
      )
        .then((result) => {
          if (!cancelled && generation === recoveryProbe.current)
            setResumable(result.resumable === true)
        })
        .catch(() => {
          if (!cancelled && generation === recoveryProbe.current)
            setResumable(false)
        })
    return () => {
      cancelled = true
    }
  }, [mode])
  // Volatile only: one issued registration identity, never browser storage.
  const registration = useRef<{
    email: string
    username: string
    password?: string
  }>()
  const [cooldown, setCooldown] = useState(0)
  const [busy, setBusy] = useState('')
  const lookup = useUsernameAvailability(
    username,
    mode === 'signup' && !sentEmail
  )
  const ownsDraftName =
    registration.current?.email === email.trim().toLowerCase() &&
    registration.current?.username.toLowerCase() === username.toLowerCase()
  const availability = ownsDraftName
    ? { state: 'available', message: 'Reserved for this signup.' }
    : lookup
  const [sendError, setSendError] = useState('')
  const formRef = useRef<HTMLFormElement>(null)
  const {
    disabled: formDisabled,
    phase,
    variants: contentVariants,
  } = getModePresentation(switching, busy, reduced)
  const [error, setError] = useState(initialError)
  const [status, setStatus] = useState('')
  const [showStandards, setShowStandards] = useState(false)
  const [passwordError, setPasswordError] = useState(false)
  const [signupErrorField, setSignupErrorField] = useState<SignupField | null>(null)
  const pending = useRef(false)
  const passed = RULES.filter((rule) => rule.test(password)).length
  const normalizedEmail = email.trim().toLowerCase()
  const sent = sentEmail === normalizedEmail && Boolean(sentEmail)
  const issues = getSignupIssues({ email, username, password, agreement, sent, code, availability })
  const signupReady = issues.length === 0
  const activeIssue = mode === 'signup'
    ? issues.find((issue) => issue.field === signupErrorField)
    : undefined
  const activeIssueField = activeIssue?.field
  const { invalid: showPasswordError, describedBy: passwordDescription } =
    getPasswordFeedback(mode, password, passwordError || activeIssueField === 'password', id)
  useEffect(() => {
    if (signupErrorField && !activeIssueField) setSignupErrorField(null)
  }, [signupErrorField, activeIssueField])
  useEffect(() => {
    if (activeIssueField)
      formRef.current?.querySelector('[data-signup-error]')?.scrollIntoView({ block: 'nearest' })
  }, [activeIssueField])
  function reportFirstSignupIssue() {
    setError('')
    setSendError('')
    setPasswordError(false)
    const field = issues[0]?.field ?? null
    setSignupErrorField(field)
    setActiveHelpField(field === 'password' || field === 'username' ? field : null)
  }
  useEffect(() => {
    if (!cooldown) return undefined
    const timer = setTimeout(() => setCooldown((value) => value - 1), 1000)
    return () => clearTimeout(timer)
  }, [cooldown])
  function switchMode(next: typeof mode) {
    recoveryProbe.current++
    setResumable(false)
    setMode(next)
    setActiveHelpField(null)
    setError('')
    setStatus('')
    setSendError('')
    setCode('')
    setSentEmail('')
    setPassword('')
    setShowPassword(false)
    setPasswordError(false)
    setSignupErrorField(null)
    registration.current = undefined
  }
  function validateEmail() {
    if (!isValidEmail(email)) throw new Error('Enter a valid email address.')
  }
  function validateSignup(checkAvailability = true) {
    if (!validUsername(username)) throw new Error(usernameInvalidMessage)
    if (reservedUsername(username)) throw new Error(usernameReservedMessage)
    if (checkAvailability && !sent && availability.state === 'taken')
      throw new Error(usernameTakenMessage)
    if (!validSignupPassword(password)) {
      setPasswordError(true)
      return false
    }
    if (!agreement)
      throw new Error('Agree to the Usual & Unusual rules to continue.')
    return true
  }
  async function run(
    action: string,
    task: () => Promise<void>,
    propagate = false
  ) {
    if (pending.current) return
    pending.current = true
    setBusy(action)
    setSignupErrorField(null)
    setPasswordError(false)
    setError('')
    setStatus('')
    setSendError('')
    try {
      await task()
    } catch (cause) {
      const message =
        cause instanceof Error
          ? cause.message
          : 'Authentication failed. Please try again.'
      if (message === pendingSignupUnavailableMessage) {
        setResumable(false)
        registration.current = undefined
        setSentEmail('')
        setCode('')
      }
      if (action === 'send') setSendError(message)
      else setError(message)
      if (propagate) throw cause
    } finally {
      pending.current = false
      setBusy('')
    }
  }
  const sendCode = async (intent: 'create' | 'resend') => {
    await run(
      'send',
      async () => {
        validateEmail()
        if (mode === 'signup' && !validateSignup())
          throw new Error('Password must meet all requirements.')
        const sendAction = mode === 'recovery' ? 'recover' : 'signup-code'
        const sameRegistration = registration.current?.email === normalizedEmail
        if (
          mode === 'signup' &&
          intent === 'resend' &&
          sameRegistration &&
          !ownsDraftName
        ) {
          await marketplaceRequest(
            '/api/auth/correct-signup-username',
            'POST',
            {
              email: normalizedEmail,
              username,
              password,
              agreement,
            }
          )
          registration.current = { ...registration.current!, username }
          setCode('')
        }
        await marketplaceRequest(
          `/api/auth/${
            mode === 'signup' && intent === 'resend'
              ? 'resend-signup'
              : sendAction
          }`,
          'POST',
          {
            email: normalizedEmail,
            password,
            agreement,
            ...signupUsername(mode, username),
          }
        )
        if (mode === 'signup' && !sameRegistration)
          registration.current = { email: normalizedEmail, username, password }
        setSentEmail(normalizedEmail)
        recoveryProbe.current++
        setResumable(false)
        setCode('')
        setCooldown(60)
        setStatus(
          mode === 'recovery'
            ? 'If this account exists, a recovery code has been sent. Check your inbox.'
            : 'Verification code sent. Check your inbox.'
        )
      },
      true
    )
  }
  const resumeSignup = async () => {
    await run(
      'send',
      async () => {
        validateEmail()
        if (!validateSignup(false))
          throw new Error('Password must meet all requirements.')
        await marketplaceRequest('/api/auth/resend-signup', 'POST', {
          resumeSignup: true,
          email: normalizedEmail,
          username,
          password,
          agreement,
        })
        // This is only a draft identity. OTP + the existing username RPC prove
        // ownership before any password edit; availability is not authentication.
        registration.current = { email: normalizedEmail, username }

        setSentEmail(normalizedEmail)
        setCode('')
        setCooldown(60)
        setStatus('Verification code sent. Check your inbox.')
      },
      true
    )
  }
  const submitForm = async (propagate = false) => {
    if (mode === 'signup' && !signupReady) {
      reportFirstSignupIssue()
      return
    }
    await run(
      'submit',
      async () => {
        validateEmail()
        if (!password) throw new Error('Enter your password.')
        if (mode === 'signup' && !validateSignup()) return
        if (mode !== 'signin' && (!sent || !/^\d{6,10}$/.test(code.trim())))
          throw new Error('Send a code and enter it from your email.')
        if (mode === 'recovery' && passed !== 4)
          throw new Error('Your password must meet all four requirements.')
        await marketplaceRequest(`/api/auth/${modeCopy[mode].action}`, 'POST', {
          email: normalizedEmail,
          password,
          code: code.trim(),
          agreement,
          ...signupUsername(mode, username),
          ...(mode === 'signup'
            ? {
                updateSignupPassword:
                  registration.current?.password !== password,
              }
            : {}),
        })
        await onAuthenticated(mode)
      },
      propagate
    )
  }
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    submitForm().catch(() => {})
  }
  const editSignup = () => {
    if (pending.current) return
    setSentEmail('')
    setCode('')
    setError('')
    setSendError('')
    setStatus(
      'Edit your details, then request a new code. Use only the latest code.'
    )
    setSignupErrorField(null)
    setPasswordError(false)
    setShowPassword(false)
  }
  const { title, subtitle, submit } = modeCopy[mode]
  const sendLabel = sendCodeLabel(sent, cooldown, busy)
  return (
    <motion.section
      className={styles.composition}
      initial={false}
      animate={phase}
      variants={contentVariants}
      onAnimationComplete={(definition: unknown) => {
        if (definition === 'hidden') switchMode(requestedMode)
      }}
    >
      <div className={styles.header}>
        <button
          type="button"
          className={styles.dismiss}
          aria-label="Close authentication"
          onClick={onClose}
        >
          <X size={20} aria-hidden={true} />
        </button>
        <motion.h2
          id="auth-title"
          initial={false}
          animate={phase}
          variants={contentVariants}
        >
          {title}
        </motion.h2>
        <motion.p initial={false} animate={phase} variants={contentVariants}>
          {subtitle}
        </motion.p>
      </div>
      <div className={styles.card}>
        <AuthModeTabs
          mode={mode}
          busy={busy}
          switching={switching}
          onSelect={setRequestedMode}
        />
        <motion.form
          id={`${fieldPrefix}-form`}
          name={`${fieldPrefix}-form`}
          ref={formRef}
          className={styles.form}
          data-auth-mode={mode}
          noValidate={true}
          initial={false}
          animate={phase}
          variants={contentVariants}
          onFocusCapture={(event: FocusEvent<HTMLFormElement>) => {
            setActiveHelpField(focusedHelpField(event.target, activeHelpField))
          }}
          onSubmit={handleSubmit}
        >
          {error && (
            <p role="alert" className={styles.error}>
              {error}
            </p>
          )}
          {status && (
            <p role="status" className={styles.status}>
              {status}
            </p>
          )}
          <div className={styles.field}>
            <label htmlFor={`${fieldPrefix}-email`}>Email</label>
            <div className={styles.emailInput}>
              <input
                className={styles.input}
                id={`${fieldPrefix}-email`}
                name={mode === 'recovery' ? 'email' : `${fieldPrefix}-email`}
                type="email"
                required={true}
                autoComplete={
                  {
                    signin: 'username',
                    signup: 'section-signup email',
                    recovery: 'email',
                  }[mode]
                }
                placeholder="you@example.com"
                value={email}
                disabled={formDisabled || (mode === 'signup' && sent)}
                aria-describedby={`${id}-access${activeIssueField === 'email' ? ` ${id}-email-error` : ''}`}
                aria-invalid={activeIssueField === 'email' || undefined}
                onChange={(event) => {
                  setEmail(event.target.value)
                  setCode('')
                }}
              />
              <MailIcon className={styles.inputIcon} aria-hidden={true} />
            </div>
            <p id={`${id}-access`} className={styles.helper}>
              Verify your email before using protected UU features.
            </p>
            {activeIssueField === 'email' && (
              <p id={`${id}-email-error`} role="alert" data-signup-error="email" className={styles.error}>{activeIssue?.message}</p>
            )}
          </div>
          <UsernameField
            visible={mode === 'signup'}
            id={id}
            value={username}
            disabled={formDisabled || sent}
            active={activeHelpField === 'username'}
            availability={availability}
            error={activeIssueField === 'username' ? activeIssue?.message : undefined}
            suppressErrors={Boolean(activeIssueField)}
            onChange={setUsername}
          />
          {mode === 'signup' &&
            !sent &&
            registration.current?.email === normalizedEmail && (
              <p className={styles.helper}>
                Your username is reserved for this signup and can be corrected
                before verification. Normal username changes follow the
                seven-day rule after verification.
              </p>
            )}
          <div className={styles.field} data-help-field="password">
            <label htmlFor={`${fieldPrefix}-password`}>
              {mode === 'recovery' ? 'New password' : 'Password'}
            </label>
            <div className={styles.password}>
              <input
                className={styles.input}
                id={`${fieldPrefix}-password`}
                name={
                  mode === 'recovery' ? 'password' : `${fieldPrefix}-password`
                }
                type={showPassword ? 'text' : 'password'}
                required={true}
                minLength={modeCopy[mode].minLength}
                autoComplete={
                  mode === 'signin' ? 'current-password' : 'new-password'
                }
                value={password}
                disabled={formDisabled || (mode === 'signup' && sent)}
                aria-describedby={passwordDescription}
                aria-invalid={showPasswordError}
                onChange={(event) => {
                  const value = event.target.value
                  setPassword(value)
                  if (validSignupPassword(value)) setPasswordError(false)
                  if (mode === 'signup' && value !== password) {
                    setSendError((current) =>
                      signupPasswordErrors.has(current) ? '' : current
                    )
                    setError((current) =>
                      signupPasswordErrors.has(current) ? '' : current
                    )
                  }
                }}
              />
              <button
                className={styles.reveal}
                type="button"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-pressed={showPassword}
                aria-controls={`${fieldPrefix}-password`}
                onClick={() => setShowPassword((shown) => !shown)}
              >
                {showPassword ? (
                  <EyeOffIcon aria-hidden={true} />
                ) : (
                  <EyeIcon aria-hidden={true} />
                )}
              </button>
            </div>
            {mode !== 'signin' && (
              <>
                <FieldHelp
                  id={`${id}-password-help`}
                  active={activeHelpField === 'password'}
                >
                  <div aria-hidden={true} className={styles.progress}>
                    {RULES.map((rule, index) => (
                      <span
                        key={rule.label}
                        className={index < passed ? styles.passed : undefined}
                      />
                    ))}
                  </div>
                  <ul
                    id={`${id}-rules`}
                    className={styles.rules}
                    aria-live="polite"
                  >
                    {RULES.map((rule) => {
                      const met = rule.test(password)
                      return (
                        <li
                          key={rule.label}
                          className={met ? styles.met : undefined}
                        >
                          {met ? (
                            <CheckIcon aria-hidden={true} />
                          ) : (
                            <CircleIcon aria-hidden={true} />
                          )}
                          {rule.label}
                          <span className={styles.srOnly}>
                            {met ? ' (satisfied)' : ' (required; not yet met)'}
                          </span>
                        </li>
                      )
                    })}
                  </ul>
                </FieldHelp>
                {showPasswordError && (
                  <p
                    id={`${id}-password-error`}
                    data-signup-error={activeIssueField === 'password' ? 'password' : undefined}
                    role="alert"
                    className={styles.error}
                  >
                    Password must meet all requirements.
                  </p>
                )}
              </>
            )}
          </div>
          {mode === 'signup' && !sent && resumable && (
            <div>
              <p className={styles.helper}>
                A verification code was requested for this signup. Resume only
                this pending registration.
              </p>
              <StatefulButton
                className={styles.send}
                disabled={formDisabled}
                successText="Sent"
                errorText="Retry"
                onClick={resumeSignup}
              >
                Resume verification
              </StatefulButton>
            </div>
          )}
          {mode !== 'signin' && (
            <div className={styles.field}>
              <label htmlFor={`${id}-code`}>Verification code</label>
              <div className={styles.codeRow}>
                <input
                  className={styles.input}
                  id={`${id}-code`}
                  name="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={10}
                  value={code}
                  disabled={formDisabled}
                  aria-invalid={activeIssueField === 'code' || undefined}
                  aria-describedby={activeIssueField === 'code' ? `${id}-code-error` : undefined}
                  onChange={(event) => setCode(event.target.value)}
                />
                <StatefulButton
                  className={styles.send}
                  type="button"
                  disabled={sendCodeDisabled(switching, busy, cooldown)}
                  successText="Sent"
                  errorText="Retry"
                  minLoadingMs={200}
                  onClick={() =>
                    sendCode(
                      sent || registration.current?.email === normalizedEmail
                        ? 'resend'
                        : 'create'
                    )
                  }
                >
                  {sendLabel}
                </StatefulButton>
              </div>
              {sendError && (
                <p role="alert" className={styles.error}>
                  {sendError}
                </p>
              )}
              {activeIssueField === 'code' && (
                <p id={`${id}-code-error`} role="alert" data-signup-error="code" className={styles.error}>
                  {activeIssue?.message}
                </p>
              )}
            </div>
          )}
          {mode === 'signup' && sent && (
            <div>
              <p className={styles.helper}>
                Need to change your signup information?
              </p>
              <button
                type="button"
                className={styles.secondary}
                disabled={formDisabled}
                onClick={editSignup}
              >
                Edit signup details
              </button>
            </div>
          )}
          {mode === 'signup' && (
            <div className={styles.agreement}>
              <input
                id={`${id}-terms`}
                type="checkbox"
                required={true}
                checked={agreement}
                aria-invalid={activeIssueField === 'agreement' || undefined}
                aria-describedby={activeIssueField === 'agreement' ? `${id}-agreement-error` : undefined}
                disabled={formDisabled || sent}
                onChange={(event) => setAgreement(event.target.checked)}
              />
              <div>
                <label htmlFor={`${id}-terms`}>
                  I agree to the Marketplace rules
                </label>
                <button
                  className={styles.information}
                  type="button"
                  aria-label="Read Community Standards"
                  onClick={() => setShowStandards(true)}
                >
                  !
                </button>
              </div>
            </div>
          )}
          {activeIssueField === 'agreement' && (
            <p id={`${id}-agreement-error`} role="alert" data-signup-error="agreement" className={styles.error}>{activeIssue?.message}</p>
          )}
          {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- The focusable requirements group exposes feedback when its native Hold button is disabled. */}
          <div
            className={styles.submitRow}
            role={mode === 'signup' && !signupReady ? 'group' : undefined}
            tabIndex={mode === 'signup' && !signupReady ? 0 : undefined}
            aria-label={
              mode === 'signup' && !signupReady
                ? 'Create account requirements'
                : undefined
            }
            onKeyDown={(event) => {
              if (
                mode === 'signup' &&
                !signupReady &&
                (event.key === 'Enter' || event.key === ' ')
              ) {
                event.preventDefault()
                reportFirstSignupIssue()
              }
            }}
            onPointerDownCapture={() => {
              if (mode === 'signup' && !signupReady) {
                reportFirstSignupIssue()
              }
            }}
          >
            {mode === 'signin' && (
              <button
                type="submit"
                disabled={formDisabled}
                hidden
                tabIndex={-1}
                aria-hidden="true"
              />
            )}
            <AuthSubmit
              mode={mode}
              disabled={formDisabled || (mode === 'signup' && !signupReady)}
              busy={busy}
              label={submit}
              form={formRef}
            />
          </div>
          {mode === 'signup' && !signupReady && (
            <p role="status" className={styles.helper}>
              {sent
                ? 'Enter the latest verification code to continue.'
                : 'Complete all required fields to begin verification.'}
            </p>
          )}
          {mode === 'signin' && (
            <div className={styles.forgotRow}>
              <button
                type="button"
                className={styles.secondary}
                disabled={formDisabled}
                onClick={() => setRequestedMode('recovery')}
              >
                Forgot password?
              </button>
            </div>
          )}
        </motion.form>
      </div>
      <div className={styles.privacy}>
        <ShieldCheckIcon aria-hidden={true} />
        <div>
          <strong>Email verification required</strong>
          <p>
            Use your personal or Western email to create a UU account. Verify
            your email to get started. Western email verification for campus
            identity is optional and available in Settings.
          </p>
        </div>
      </div>
      {showStandards && (
        <CommunityStandards onClose={() => setShowStandards(false)} />
      )}
    </motion.section>
  )
}
