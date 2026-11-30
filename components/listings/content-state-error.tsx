import ShiningButton from '@/components/animata/button/shining-button'
import { ContentStateRegion } from './workspace-empty'

export function ContentStateError({
  onRetry,
  className = '',
}: {
  children: string
  onRetry: () => void
  className?: string
}) {
  return (
    <ContentStateRegion className={className}>
      <div
        role="status"
        aria-label="Content could not be loaded"
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 12,
          minHeight: 180,
          padding: '16px 0',
        }}
      >
        <p style={{ color: '#f8f2fc', margin: 0, textAlign: 'center' }}>
          Unable to load content.
        </p>
        <ShiningButton
          size="compact"
          variant="purple"
          showArrow={false}
          onClick={onRetry}
        >
          Retry
        </ShiningButton>
      </div>
    </ContentStateRegion>
  )
}
