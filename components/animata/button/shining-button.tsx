import cn from 'classnames'
import { ArrowLeft, ArrowRight } from 'lucide-react'
import type { KeyboardEventHandler, MouseEventHandler, ReactNode } from 'react'

import { useAuthModal } from '@/components/auth/auth-modal'
import { Link } from '@ui/link/link'

import styles from './responsive-action-button.module.css'

export default function ShiningButton({
  children = 'Log in',
  href,
  onClick,
  onNavigate,
  variant = 'purple',
  size = 'default',
  disabled = false,
  desktopAppearance = false,
  widthMode,
  loading = false,
  showArrow = true,
  arrowDirection = 'right',
  type = 'button',
  form,
  onKeyDown,
  ariaExpanded,
  ariaControls,
  ariaHasPopup,
}: {
  children?: ReactNode
  href?: string
  onClick?: MouseEventHandler<HTMLButtonElement>
  onNavigate?: MouseEventHandler<HTMLAnchorElement>
  variant?: 'blue' | 'dark-blue' | 'green' | 'purple' | 'red' | 'outline' | 'white'
  size?: 'default' | 'compact'
  disabled?: boolean
  loading?: boolean
  showArrow?: boolean
  arrowDirection?: 'left' | 'right'
  type?: 'button' | 'submit'
  form?: string
  desktopAppearance?: boolean
  widthMode?: 'intrinsic' | 'full'
  onKeyDown?: KeyboardEventHandler<HTMLButtonElement>
  ariaExpanded?: boolean
  ariaControls?: string
  ariaHasPopup?: 'menu'
}) {
  const { openAuth } = useAuthModal()
  const className = cn(
    'shining-button',
    size === 'compact' && 'shining-button--compact',
    desktopAppearance && !widthMode && styles.desktopAppearance,
    widthMode === 'intrinsic' && 'shining-button--intrinsic',
    widthMode === 'full' && 'shining-button--full',
    variant === 'red' && styles.red,
    variant === 'blue' && styles.blue,
    variant === 'dark-blue' && styles.darkBlue,
    variant === 'outline' && 'shining-button--outline',
    variant === 'white' && 'shining-button--white',
    {
      'shining-button--green': variant === 'green',
    }
  )
  const content = (
    <span className="shining-button__body">
      {showArrow && arrowDirection === 'left' && (
        <ArrowLeft
          className="shining-button__arrow shining-button__arrow--left"
          aria-hidden="true"
          size={24}
        />
      )}
      <span className="shining-button__label">{children}</span>
      {showArrow && arrowDirection === 'right' && (
        <ArrowRight
          className="shining-button__arrow"
          aria-hidden="true"
          size={24}
        />
      )}
      <span className="shining-button__highlight" aria-hidden="true" />
    </span>
  )
  const shiningAction =
    onClick || !href ? (
      <button
        type={type === 'submit' ? 'submit' : 'button'}
        form={form}
        className={className}
        disabled={disabled}
        aria-busy={loading || undefined}
        aria-disabled={disabled || loading || undefined}
        aria-expanded={ariaExpanded}
        aria-controls={ariaControls}
        aria-haspopup={ariaHasPopup}
        onKeyDown={onKeyDown}
        onClick={
          onClick || (() => openAuth({ mode: 'signin', intent: 'login' }))
        }
      >
        {content}
      </button>
    ) : (
      <Link href={href} className={className} onClick={onNavigate}>
        {content}
      </Link>
    )
  return shiningAction
}
