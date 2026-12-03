import { AnimatePresence, m, useReducedMotion } from 'framer-motion'
import { ChevronDown, LogOut, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import ShiningButton from '@/components/animata/button/shining-button'
import { dropdownPanelTransition } from '@/components/ui/dropdown-motion'

import styles from './profile.module.css'
import menuStyles from './settings-logout.module.css'

type MenuPosition = { left: number; width: number; top?: number; bottom?: number; maxHeight: number }

function menuPosition(trigger: HTMLButtonElement, height = 106): MenuPosition {
  const rect = trigger.getBoundingClientRect()
  const margin = 12
  const gap = 6
  const width = Math.min(180, Math.max(0, window.innerWidth - margin * 2))
  const left = Math.max(margin, Math.min(rect.right - width, window.innerWidth - width - margin))
  const below = window.innerHeight - rect.bottom - gap - margin
  const above = rect.top - gap - margin
  const up = below < height && above > below
  const maxHeight = Math.max(0, up ? above : below)
  return up
    ? { left, width, bottom: Math.max(margin, window.innerHeight - rect.top + gap), maxHeight }
    : { left, width, top: Math.max(margin, rect.bottom + gap), maxHeight }
}

export function SettingsLogout({
  onConfirm,
}: {
  onConfirm: () => Promise<() => void>
}) {
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<MenuPosition | null>(null)
  const anchor = useRef<HTMLSpanElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const menuId = useId()
  const reduced = Boolean(useReducedMotion())
  const confirmed = useRef<(() => void) | null>(null)
  const pending = useRef(false)
  const active = useRef(false)
  const mounted = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const successTimer = useRef<ReturnType<typeof setTimeout>>()
  const [succeeded, setSucceeded] = useState(false)

  const revealConfirmed = () => {
    const reveal = confirmed.current
    confirmed.current = null
    reveal?.()
  }
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      clearTimeout(successTimer.current)
      // The provider lives above Settings. A successful sign-out must still
      // reveal Welcome if Settings unmounts while the request is in flight.
      const reveal = confirmed.current
      confirmed.current = null
      reveal?.()
    }
  }, [])

  const close = (restoreFocus = true) => {
    if (pending.current) return
    active.current = false
    setOpen(false)
    if (restoreFocus) anchor.current?.querySelector('button')?.focus()
  }
  useEffect(() => {
    if (!open) return
    const reposition = () => {
      const trigger = anchor.current?.querySelector('button')
      if (trigger) setPosition(menuPosition(trigger, panel.current?.scrollHeight))
    }
    reposition()
    panel.current?.querySelector<HTMLButtonElement>('[data-logout-cancel]')?.focus()
    const pointer = (event: PointerEvent) => {
      if (!pending.current && event.target instanceof Node &&
          !anchor.current?.contains(event.target) && !panel.current?.contains(event.target)) {
        active.current = false
        setOpen(false)
      }
    }
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      if (!pending.current) {
        active.current = false
        setOpen(false)
        anchor.current?.querySelector('button')?.focus()
      }
    }
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(reposition)
    if (panel.current) observer?.observe(panel.current)
    document.addEventListener('pointerdown', pointer, true)
    document.addEventListener('keydown', key, true)
    window.addEventListener('resize', reposition)
    window.addEventListener('scroll', reposition, true)
    return () => {
      observer?.disconnect()
      document.removeEventListener('pointerdown', pointer, true)
      document.removeEventListener('keydown', key, true)
      window.removeEventListener('resize', reposition)
      window.removeEventListener('scroll', reposition, true)
    }
  }, [open])

  const confirm = () => {
    if (!active.current || pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    void Promise.resolve().then(onConfirm)
      .then((reveal) => {
        if (!mounted.current) {
          reveal()
          return
        }
        confirmed.current = reveal
        setSucceeded(true)
        successTimer.current = setTimeout(() => {
          active.current = false
          setOpen(false)
        }, 450)
      })
      .catch((reason) => {
        pending.current = false
        if (!mounted.current) return
        setBusy(false)
        setError(reason instanceof Error ? reason.message : 'Unable to sign out. Please retry.')
      })
  }
  return (
    <>
      <span ref={anchor} className={styles.accountAction}>
        <ShiningButton
          variant="red"
          size="compact"
          showArrow={false}
          disabled={busy}
          loading={busy}
          ariaExpanded={open}
          ariaControls={open ? menuId : undefined}
          onClick={(event) => {
            if (pending.current) return
            if (open) { close(); return }
            setError('')
            setSucceeded(false)
            setPosition(menuPosition(event.currentTarget))
            active.current = true
            setOpen(true)
          }}
        >
          Log out <ChevronDown size={16} aria-hidden="true" className={open ? menuStyles.chevronOpen : menuStyles.chevron} />
        </ShiningButton>
      </span>
      {typeof document !== 'undefined' && createPortal(
        <AnimatePresence onExitComplete={revealConfirmed}>
          {open && position && (
            <m.div
              key="logout-confirmation"
              id={menuId}
              ref={panel}
              className={menuStyles.confirmMenu}
              role="group"
              aria-label="Confirm sign out"
              aria-busy={busy}
              style={{ ...position, transformOrigin: position.bottom !== undefined ? 'bottom right' : 'top right' }}
              initial={{ opacity: 0, scale: reduced ? 1 : 0.95 }}
              animate={{ opacity: 1, scale: 1, transition: dropdownPanelTransition(reduced, false) }}
              exit={{ opacity: 0, scale: reduced ? 1 : 0.95, transition: dropdownPanelTransition(reduced, true) }}
            >
              <button type="button" data-logout-cancel className={menuStyles.cancel} disabled={busy} onClick={() => close()}>
                <X size={18} aria-hidden="true" /><span>Cancel</span>
              </button>
              <button type="button" className={menuStyles.confirm} disabled={busy} onClick={confirm}>
                <LogOut size={18} aria-hidden="true" /><span>{succeeded ? 'Signed out' : busy ? 'Signing out…' : 'Log out'}</span>
              </button>
              {error && <p role="alert" className={menuStyles.error}>{error}</p>}
            </m.div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </>
  )
}
