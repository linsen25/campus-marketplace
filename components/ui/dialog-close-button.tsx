import { X } from 'lucide-react'
import type { ButtonHTMLAttributes } from 'react'

import styles from './dialog-close-button.module.css'

type DialogCloseButtonProps = Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'children' | 'type'
>

/** Shared UU dialog close button. Parent controls the actual close lifecycle. */
export function DialogCloseButton({
  className,
  'aria-label': ariaLabel = 'Close dialog',
  ...props
}: DialogCloseButtonProps) {
  return (
    <button
      {...props}
      type="button"
      aria-label={ariaLabel}
      className={[styles.close, className].filter(Boolean).join(' ')}
    >
      <X size={20} aria-hidden="true" />
    </button>
  )
}
