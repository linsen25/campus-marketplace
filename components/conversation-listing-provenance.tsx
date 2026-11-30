import type { ConversationListingProvenance as Provenance } from '@/types/conversation'

import { ConversationChannelBadge } from '@/components/shops/shop-pro-badge'

import styles from './conversation-listing-provenance.module.css'

export function ConversationListingProvenance({
  provenance,
}: {
  provenance?: Provenance
}) {
  if (!provenance) return null
  return (
    <span className={styles.provenance} title={provenance.channel === 'shop' ? provenance.shopName : undefined}>
      {provenance.channel === 'shop' && <span>{provenance.shopName} &middot; </span>}
      <ConversationChannelBadge channel={provenance.channel} />
    </span>
  )
}
