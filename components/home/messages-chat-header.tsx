import { PanelLeftOpen } from 'lucide-react'
import ShiningButton from '@/components/animata/button/shining-button'
import { ConversationChannelBadge } from '@/components/shops/shop-pro-badge'
import { ConversationListingProvenance } from '@/components/conversation-listing-provenance'
import { UserAvatar } from '@/components/ui/user-avatar'
import type { ChatListing, ChatShop } from '@/types/conversation'
import styles from './messages-chat.module.css'

/** Shared live and local-example header. All navigation remains in the caller. */
export function MessagesChatHeader({ name, image, time, listing, shop, otherParticipantId, onExpandConversations, onViewListing }: {
  name: string; image?: string; time?: string; listing?: ChatListing; shop?: ChatShop; otherParticipantId?: string;
  onExpandConversations?: () => void; onViewListing?: () => void;
}) {
  return (
      <header className={styles.header}>
        <div className={styles.identity}>
          {onExpandConversations && (
            <button type="button" className={styles.conversationsToggle}
              aria-label="Expand conversations" aria-expanded={false}
              onClick={onExpandConversations}>
              <PanelLeftOpen size={22} aria-hidden="true" />
            </button>
          )}
          <div className={styles.participantAvatar}>
            <UserAvatar username={name} userId={otherParticipantId} image={image} />
          </div>
          <div className={styles.identityText}>
            <h3 title={listing ? listing.title : shop?.name}>
              {listing ? listing.title : shop?.name}
            </h3>
            <span title={time}>{name}</span>
            {listing ? (
              <ConversationListingProvenance provenance={listing.provenance} />
            ) : (
              <small><ConversationChannelBadge channel="shop" /></small>
            )}
          </div>
        </div>
        {listing && onViewListing && (
          <span className={styles.listingAction}>
            <ShiningButton
              variant={listing.provenance?.channel === 'shop' ? 'white' : 'purple'}
              onClick={onViewListing}
            >
              View listing
            </ShiningButton>
          </span>
        )}
      </header>
  )
}
