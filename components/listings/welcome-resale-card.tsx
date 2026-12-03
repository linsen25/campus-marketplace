import { useCallback, useRef, useState } from 'react'

import { ReportIconTrigger } from '@/components/shops/report-shop-action'
import { FadingDialog } from '@/components/ui/fading-dialog'
import ShiningButton from '@/components/animata/button/shining-button'
import { homepageListingDemo as example } from '@/lib/fixtures/homepage-listing-demo'
import type { Listing } from '@/types/listing'

import { ListingFavoriteControl } from './listing-card-presentation'
import { renderPublishedListingCard } from './published-listing-card'
import local from './welcome-resale-gallery.module.css'

// A fictional local fixture. Never use a real seller ID or pass to a live API.
export const welcomeChairListing: Listing = {
  ...example,
  id: 'welcome-demo-chair', listingChannel: 'resale', currency: 'CAD', status: 'available',
  seller: { id: 'welcome-demo-alex', displayName: example.seller.displayName, uwoEmailVerified: example.seller.westernEmailVerified },
  preferredFulfillment: 'ON_CAMPUS', preferredPaymentMode: 'uu_pay', meetingArea: 'ON_CAMPUS',
  createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
}
// Sample rating for the existing Market summary, not a real review or seller record.


/** Local controller for the exact Market renderer. No live identity/review hooks. */
export function WelcomeResaleCard({ listing = welcomeChairListing }: { listing?: Listing } = {}) {
  const identity = { avatar: '/static/images/uu-welcome-alex-avatar.svg', profileError: false, ratingError: false, summary: { subjectType: 'resale_seller' as const, subjectId: listing.seller.id, reviewCount: 1, averageRating: 4.0 } }
  const [favorite, setFavorite] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [photoIndex, setPhotoIndex] = useState(0)
  const [preview, setPreview] = useState(false)
  const [notice, setNotice] = useState('')
  const [sellerInfo, setSellerInfo] = useState(false)
  const afterClose = useRef<(() => void) | null>(null)
  const changed = useCallback((active: boolean) => {
    setExpanded(active)
    if (!active) {
      setPhotoIndex(0); setPreview(false); setNotice('')
      const next = afterClose.current; afterClose.current = null; next?.()
    }
  }, [])
  const viewSeller = () => setSellerInfo(true)
  return <>
    {renderPublishedListingCard({
      listing, marketLayout: true, opaqueMediaEntrance: true, demo: true,
      identity, viewIdentity: viewSeller, onViewSeller: viewSeller, afterClose,
      favoriteControl: <ListingFavoriteControl liked={favorite} onChange={setFavorite} />,
      reportControl: <ReportIconTrigger title="Report Product" triggerLabel="Report Resale Product" onClick={() => setNotice('This is an example listing. No report has been sent.')} />,
      canInteract: true, signedIn: false,
      messaging: { busy: false, error: '', contact: async () => { setNotice('This is an example listing. No seller has been contacted.') } },
      offerContext: { enabled: true, busy: false, disabled: false, label: 'Make New Offer', reason: '', error: '', open: async () => { setNotice('This is an example listing. No offer has been sent. Explore How UU Works to try the offer flow.') } },
      overlayActive: expanded, photoIndex, previewPhoto: preview,
      setActivePhoto: setPhotoIndex, setPreviewPhoto: setPreview, overlayChanged: changed,
      localNotice: <p className={local.demoNotice} role="status">{notice || 'Example listing · fictional seller and sample rating. No live transaction.'}</p>,
    })}
    {sellerInfo && <FadingDialog aria-label="Example seller" onRequestClose={() => setSellerInfo(false)}>
      <div className={local.demoSellerInfo}>
        <h3>Example seller</h3>
        <p>Alex is a fictional seller. The avatar and rating shown are illustrative. The real View Seller page includes the seller’s profile and existing reviews. No real seller or review record is associated with this example.</p>
        <ShiningButton variant="purple" widthMode="full" showArrow={false} onClick={() => setSellerInfo(false)}>Done</ShiningButton>
      </div>
    </FadingDialog>}
  </>
}
