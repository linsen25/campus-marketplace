import { useState } from 'react'
import { X } from 'lucide-react'
import { FadingDialog } from '@/components/ui/fading-dialog'
import ShiningButton from '@/components/animata/button/shining-button'
import { CardFormPreview, InteracReceivingEmail } from './financial-settings'
import { StripeCardSetup } from './stripe-card-setup'
import { StripePayoutSetup } from './stripe-payout-setup'
import css from './financial-settings.module.css'
import profile from './profile.module.css'

export type AgreementSetup = 'payment_method' | 'payout_account' | 'interac'
export function AgreementSetupDialog({ kind, userId, onClose }: {
  kind: AgreementSetup
  userId: string
  onClose: () => void
}) {
  const [saved, setSaved] = useState(false)
  if (kind === 'interac') return <InteracReceivingEmail userId={userId} settings dialogOnly onDialogClose={onClose} />
  const payment = kind === 'payment_method'
  const title = payment ? 'Set up payment method' : 'Set up payouts'
  return <FadingDialog key={kind} className={`${profile.dialog} ${css.setupDialog} ${css.stripeWizardDialog} ${payment ? css.paymentDialog : css.payoutWizardDialog}`}
    aria-label={title} focusAtTop allowExternalOverlays={!payment} dismissOnBackdrop={false} onRequestClose={onClose}>
    <button type="button" className={css.stripeWizardClose} aria-label="Back to Agreement" onClick={onClose}><X size={20}/></button>
    {payment ? <div className={css.stripeSetupContent}>
      <h3>{saved ? 'Payment method saved' : title}</h3>
      {saved ? <><p>Your card is saved. No payment has been made.</p><ShiningButton onClick={onClose}>Back to Agreement</ShiningButton></> : <>
        <p className={css.stripePrivacy}>Your full card details are submitted directly to Stripe. Saving a card does not charge you.</p>
        <StripeCardSetup preview={<CardFormPreview/>} onCancel={onClose} onComplete={async (method) => {
          if (method.status === 'set') { setSaved(true); window.dispatchEvent(new Event('marketplace-financial-changed')) }
        }}/>
      </>}
    </div> : <StripePayoutSetup user={userId} manage={false} onClose={onClose} onStatus={async () => {
      window.dispatchEvent(new Event('marketplace-financial-changed'))
    }}/>} 
  </FadingDialog>
}
