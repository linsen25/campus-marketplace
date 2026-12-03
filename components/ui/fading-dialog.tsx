import cn from 'classnames'
import { usePresence, useReducedMotion } from 'framer-motion'
import { useEffect, useRef } from 'react'
import type { DialogHTMLAttributes } from 'react'
import { createPortal } from 'react-dom'

import { acquireDialogScrollLock } from '@/utils/dialog-scroll-lock'

import styles from './fading-dialog.module.css'

export const dialogExitDuration = 180

// Keep the native modal in the top layer, with focus trapped, until exit finishes.
export function FadingDialog({
  className,
  children,
  onClickCapture,
  onRequestClose,
  onCancel,
  onKeyDownCapture,
  focusAtTop = false,
  dismissOnBackdrop = true,
  allowExternalOverlays = false,
  ...props
}: DialogHTMLAttributes<HTMLDialogElement> & {
  onRequestClose?: () => void
  focusAtTop?: boolean
  dismissOnBackdrop?: boolean
  // Stripe Connect may render interactive overlays outside this dialog.
  allowExternalOverlays?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [present, remove] = usePresence()
  const reduced = useReducedMotion()
  useEffect(() => {
    const dialog = ref.current
    const opener = document.activeElement
    const releaseScroll = acquireDialogScrollLock()
    // Keep the application inert, not Stripe's body-level overlay hosts.
    const app = allowExternalOverlays ? document.getElementById('__next') : null
    const wasInert = app?.hasAttribute('inert') ?? false
    const restoreApp = () => {
      if (app && !wasInert) app.removeAttribute('inert')
    }
    try {
      if (allowExternalOverlays) {
        if (!app || app.contains(dialog)) throw new Error('External overlay dialog requires a body portal')
        app.setAttribute('inert', '')
        dialog?.show()
      } else dialog?.showModal()
    } catch (error) {
      restoreApp()
      releaseScroll()
      throw error
    }
    // Opt-in dialog focus runs synchronously with showModal, before its first
    // painted frame. Native focus otherwise scrolls to the first bottom action.
    if (focusAtTop && dialog) {
      dialog.focus({ preventScroll: true })
      dialog.scrollTop = 0
    }
    return () => {
      dialog?.close()
      restoreApp()
      releaseScroll()
      if (opener instanceof HTMLElement && opener.isConnected)
        opener.focus({ preventScroll: true })
    }
  }, [focusAtTop, allowExternalOverlays])
  useEffect(() => {
    if (present) return undefined
    const timer = setTimeout(() => remove?.(), reduced ? 0 : dialogExitDuration)
    return () => clearTimeout(timer)
  }, [present, reduced, remove])
  return createPortal(
    <>
    {allowExternalOverlays && (
      <div
        className={styles.externalBackdrop}
        data-exiting={!present || undefined}
        aria-hidden="true"
        onClick={() => { if (present && dismissOnBackdrop) onRequestClose?.() }}
      />
    )}
    <dialog
      {...props}
      ref={ref}
      className={cn(className, styles.fade, allowExternalOverlays && styles.externalOverlays)}
      data-exiting={!present || undefined}
      onCancel={(event) => {
        event.preventDefault()
        if (!present) return
        if (onRequestClose) onRequestClose()
        else onCancel?.(event)
      }}
      onClickCapture={(event) => {
        if (!present) {
          event.preventDefault()
          event.stopPropagation()
        } else {
          const rect = event.currentTarget.getBoundingClientRect()
          if (
            event.target === event.currentTarget &&
            (event.clientX < rect.left ||
              event.clientX > rect.right ||
              event.clientY < rect.top ||
              event.clientY > rect.bottom)
          ) {
            if (dismissOnBackdrop) onRequestClose?.()
          }
          onClickCapture?.(event)
        }
      }}
      onKeyDown={(event) => {
        props.onKeyDown?.(event)
        // Escape inside the UU shell closes it; Stripe iframe events stay with Stripe.
        if (allowExternalOverlays && present && !event.defaultPrevented && event.key === 'Escape') {
          event.preventDefault()
          onRequestClose?.()
        }
      }}
      onKeyDownCapture={(event) => {
        if (!present) {
          event.preventDefault()
          event.stopPropagation()
        } else onKeyDownCapture?.(event)
      }}
    >
      {children}
    </dialog>
    </>,
    document.body
  )
}
