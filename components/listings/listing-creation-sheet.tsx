import { Store, X } from 'lucide-react'
import { useCallback, useRef } from 'react'

import { FadingDialog } from '@/components/ui/fading-dialog'
import { listingWizardModes } from '@/lib/listing-wizard'
import type { Listing } from '@/types/listing'

import styles from './listing-creation-sheet.module.css'
import { ListingForm } from './listing-form'
import type { ListingLeaveGuard } from './listing-form'
/** Reuses FadingDialog's native modal, focus return and reference-counted scroll lock. */
export function ListingCreationSheet({
  mode,
  listing,
  onClose,
  onSaved,
  onGuardChange,
  previewOnly = false,
}: {
  mode: 'resale' | 'shop'
  listing?: Listing
  onClose: () => void
  onSaved: (listing: Listing) => void
  onGuardChange: (guard: ListingLeaveGuard | null) => void
  previewOnly?: boolean
}) {
  let heading: string = listingWizardModes[mode].heading
  if (listing) heading = mode === 'resale' ? 'Edit Resale' : 'Edit Product'
  else if (mode === 'shop') heading = 'Add Shop Product'
  const guard = useRef<ListingLeaveGuard | null>(null)
  const closeMenuHost = useRef<HTMLDivElement>(null)
  const setGuard = useCallback(
    (value: ListingLeaveGuard | null) => {
      guard.current = value
      onGuardChange(value)
    },
    [onGuardChange]
  )
  const close = () => {
    if (guard.current) guard.current(onClose, !listing)
    else onClose()
  }
  return (
    <FadingDialog
      dismissOnBackdrop={false}
      focusAtTop={true}
      tabIndex={-1}
      className={styles.dialog}
      aria-label={heading}
      data-listing-creation-sheet={mode}
      data-listing-creation-mode={listing ? 'edit' : 'create'}
      onRequestClose={close}
    >
      <header className={styles.header}>
        {mode === 'shop' && !listing ? (
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {/* UU Shop Create header accent: new Shop only. */}
            <Store
              size={26}
              aria-hidden="true"
              style={{ color: 'var(--creation-ink)', flexShrink: 0 }}
            />
            <span>
              Add <span style={{ color: 'var(--creation-ink)' }}>Shop Product</span>
            </span>
          </h2>
        ) : (
          <h2>{heading}</h2>
        )}
        <div ref={closeMenuHost} className={styles.closeAnchor}>
          <button type="button" aria-label={`Close ${heading}`} onClick={close}>
            <X size={21} aria-hidden={true} />
          </button>
        </div>
      </header>
      <div className={styles.body} data-listing-creation-scroll={true}>
        <ListingForm
          key={listing?.id ?? 'create'}
          listing={listing}
          mode={mode}
          previewOnly={previewOnly}
          presentation="sheet"
          onCancel={close}
          onSaved={onSaved}
          onGuardChange={setGuard}
          closeMenuHost={closeMenuHost}
        />
      </div>
    </FadingDialog>
  )
}
