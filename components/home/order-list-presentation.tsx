
import { ChevronRight } from 'lucide-react'
import { useRef, useState } from 'react'
import type { ReactNode } from 'react'

import ShiningButton from '@/components/animata/button/shining-button'
import { ListingMedia } from '@/components/listings/listing-media'
import { SegmentedControl } from '@/components/ui/segmented-control'
import type { OrderListBucket } from '@/lib/order-list-presentation'

import styles from './order-list-presentation.module.css'

export function OrderStatusTabs({
  bucket,
  activeCount,
  historyCount,
  onChange,
}: {
  bucket: OrderListBucket
  activeCount: number
  historyCount: number
  onChange: (bucket: OrderListBucket) => void
}) {
  return (
    <SegmentedControl
      ariaLabel="Order list view"
      className={styles.tabs}
      value={bucket}
      items={[
        { value: 'active', label: 'Active', count: activeCount },
        { value: 'history', label: 'History', count: historyCount },
      ]}
      onChange={onChange}
    />
  )
}

export function OrderListBadge({
  label,
  outcome,
}: {
  label: string
  outcome?: string | null
}) {
  return (
    <span className={styles.badge} data-outcome={outcome || undefined}>
      {label}
    </span>
  )
}

/** Shared list visuals only; callers retain perspective, status and navigation authority. */
export function OrderListCard({
  id,
  title,
  images,
  amount,
  fulfillment,
  outcome,
  provenance,
  state,
  actionLabel,
  onOpen,
}: {
  id: string
  title: string
  images: readonly string[]
  amount: string
  fulfillment?: string
  outcome?: string | null
  provenance?: ReactNode
  state: ReactNode
  actionLabel?: string
  onOpen: () => void | Promise<unknown>
}) {
  const action = actionLabel ?? (outcome ? 'View History' : 'View Order')
  const [opening, setOpening] = useState(false)
  const openingLock = useRef(false)

  const handleOpen = async () => {
    if (openingLock.current) return

    openingLock.current = true
    setOpening(true)

    try {
      await onOpen()
    } finally {
      openingLock.current = false
      setOpening(false)
    }
  }

  return (
    <article
      className={styles.card}
      data-order-list-card={id}
      data-order-terminal={outcome || undefined}
    >
      <div className={styles.media}>
        {images.length ? (
          <ListingMedia images={images.slice(0, 1)} alt={title} />
        ) : (
          <span>No photo available</span>
        )}
      </div>
      <div className={styles.info}>
        <h4>{title}</h4>
        {provenance}
        <p className={styles.amount}>
          {amount}
          {fulfillment && <> &middot; {fulfillment}</>}
        </p>
        <div className={styles.state}>{state}</div>
      </div>
      <button
        className={styles.mobileOpen}
        type="button"
        aria-label={`${action}: ${title}`}
        aria-busy={opening || undefined}
        disabled={opening}
        onClick={() => void handleOpen()}
      >
        <ChevronRight size={19} aria-hidden={true} />
      </button>
      <span className={styles.desktopOpen}>
        <ShiningButton
          variant="purple"
          size="compact"
          loading={opening}
          disabled={opening}
          showArrow={!opening}
          onClick={() => void handleOpen()}
        >
          {action}
        </ShiningButton>
      </span>
    </article>
  )
}
