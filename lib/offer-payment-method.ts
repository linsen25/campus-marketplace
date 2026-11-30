import type { OfferTerms } from '@/types/offer'

export function offerPaymentLabel(
  terms: Pick<OfferTerms, 'paymentMode' | 'paymentMethod'>
) {
  if (terms.paymentMode === 'uu_pay') return 'Pay by UU'
  if (terms.paymentMethod === 'in_person')
    return 'Cash on meetup · No UU payment protection'
  if (terms.paymentMethod === 'interac_etransfer')
    return 'Interac e-Transfer · No UU payment protection'
  return 'External payment · Method unspecified'
}
