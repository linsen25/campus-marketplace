import ShiningButton from '@/components/animata/button/shining-button'
import { ActionRow } from '@/components/ui/action-row'
import { DialogCloseButton } from '@/components/ui/dialog-close-button'
import { FadingDialog } from '@/components/ui/fading-dialog'

import styles from './order-payment-ui.module.css'

export function PaymentUnavailableDialog({
  onClose,
  onContact,
  busy = false,
  channel = 'resale',
}: {
  onClose: () => void
  onContact: () => void
  busy?: boolean
  channel?: 'resale' | 'shop'
}) {
  return (
    <FadingDialog
      className={styles.dialog}
      data-payment-channel={channel}
      focusAtTop
      aria-labelledby="payment-unavailable-title"
      onRequestClose={() => !busy && onClose()}
    >
      <header className={styles.header}>
        <h3 id="payment-unavailable-title">Payment isn&apos;t available yet</h3>
        <DialogCloseButton className={styles.close} disabled={busy} onClick={onClose} />
      </header>
      <p className={styles.caption}>
        The seller hasn&apos;t finished setting up their payout account. Please
        try again later or contact the seller.
      </p>
      <ActionRow>
        <span>
          <ShiningButton
            variant="outline"
            desktopAppearance={true}
            disabled={busy}
            onClick={onClose}
          >
            Close
          </ShiningButton>
        </span>
        <span>
          <ShiningButton
            variant={channel === 'shop' ? 'green' : 'purple'}
            desktopAppearance={true}
            disabled={busy}
            loading={busy}
            onClick={onContact}
          >
            {busy ? 'Opening conversation…' : 'Contact seller'}
          </ShiningButton>
        </span>
      </ActionRow>
    </FadingDialog>
  )
}
