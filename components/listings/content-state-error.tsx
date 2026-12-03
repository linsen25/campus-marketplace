import { CircleAlert, RefreshCw } from 'lucide-react'
import ShiningButton from '@/components/animata/button/shining-button'
import { ContentStateRegion } from './workspace-empty'
import styles from './content-state-error.module.css'

type ReadErrorProps = {
  title?: string
  message?: string
  onRetry?: () => void
  variant?: 'purple' | 'green'
  compact?: boolean
  className?: string
  retryLabel?: string
  disabled?: boolean
}

/** Read failures only. The caller owns loading, data retention and the real retry. */
export function ContentReadError({
  title = 'Unable to load content',
  message,
  onRetry,
  variant = 'purple',
  compact = false,
  className = '',
  retryLabel = 'Retry',
  disabled = false,
}: ReadErrorProps) {
  return (
    <div className={`${styles.state} ${compact ? styles.compact : ''} ${className}`} data-content-read-error="true" data-error-variant={variant} role="alert">
      <span className={styles.icon}><CircleAlert size={compact ? 22 : 28} aria-hidden="true" /></span>
      <div className={styles.copy}>
        <strong>{title}</strong>
        {message && message !== title ? <p>{message}</p> : onRetry ? <p>Please try again.</p> : null}
      </div>
      {onRetry && <ShiningButton size="compact" variant={variant} showArrow={false} widthMode="intrinsic" disabled={disabled} onClick={onRetry}>
        <span className={styles.retry}><RefreshCw size={15} aria-hidden="true" />{retryLabel}</span>
      </ShiningButton>}
    </div>
  )
}

/** Preserve the established listing workspace anchor for empty/failed grids. */
export function ContentStateError({
  children,
  className = '',
  ...props
}: Omit<ReadErrorProps, 'message' | 'compact'> & { children: string }) {
  return <ContentStateRegion className={className}><ContentReadError {...props} message={children} /></ContentStateRegion>
}
