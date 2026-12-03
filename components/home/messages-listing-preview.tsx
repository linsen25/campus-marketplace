import { ConversationListingProvenance } from '@/components/conversation-listing-provenance'
import { ListingMedia } from '@/components/listings/listing-media'
import { PublishedListingDetails } from '@/components/listings/published-listing-details'
import { ProductReviews } from '@/components/reviews/product-reviews'
import { DialogCloseButton } from '@/components/ui/dialog-close-button'
import { ExpandedCardPreview } from '@/components/velora/expandable-card'
import type { ChatListing } from '@/types/conversation'
import { formatListingPrice } from '@/utils/format-listing-price'

import workspaceStyles from '../listings/listing-workspace.module.css'

import styles from './messages-listing-preview.module.css'

export function MessagesListingPreview({
  listing,
  onCancel,
}: {
  listing: ChatListing
  destination: string
  onCancel: () => void
}) {
  return (
    <ExpandedCardPreview
      className={`${workspaceStyles.inlinePreview} ${styles.card}`}
      title={formatListingPrice(listing.price)}
      expandedTitle={listing.title}
      media={
        listing.photoUrls.length ? (
          <ListingMedia images={listing.photoUrls} alt={listing.title} />
        ) : (
          <span className={workspaceStyles.photoPlaceholder}>
            No photo available
          </span>
        )
      }
      topAction={
        <DialogCloseButton aria-label="Close product preview" onClick={onCancel} />
      }
    >
      {!listing.live && <ConversationListingProvenance provenance={listing.provenance} />}
      {listing.availability === 'pending' && <p>Pending transaction</p>}
      {listing.availability === 'moderated' && <p>This listing was removed by UU. New transactions are unavailable.</p>}
      {listing.live ? (
        <>
          <PublishedListingDetails listing={listing.live} />
          <ProductReviews listing={listing.live} />
        </>
      ) : (
        <div>
          <p>{listing.category}</p>
          <p>
            {listing.availability === 'deleted'
              ? 'This listing was deleted. Its original details are retained for this conversation.'
              : 'This listing is no longer publicly available.'}
          </p>
        </div>
      )}
    </ExpandedCardPreview>
  )
}
