import { useCallback, useRef, useState } from 'react'
import { MessageCircle } from 'lucide-react'
import PulseHeart from '@/components/react-bits/pulse-heart'
import ShiningButton from '@/components/animata/button/shining-button'
import { RatingStars } from '@/components/reviews/rating-stars'
import { ReportIconTrigger } from '@/components/shops/report-shop-action'
import { ShopStorefrontBackdrop, ShopStorefrontHero } from '@/components/shops/shop-storefront-preview'
import { demoShopProducts, lunaStudioDemo } from '@/components/shops/shop-demo-data'
import type { Listing } from '@/types/listing'
import { ListingFavoriteControl } from './listing-card-presentation'
import { renderPublishedListingCard } from './published-listing-card'
import detailStyles from '@/components/shops/shop-market-detail.module.css'
import styles from './homepage-marketplace-story.module.css'

function ExampleShopProduct({ listing, onChoose }: { listing: Listing; onChoose: () => void }) {
  const [favorite, setFavorite] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [photoIndex, setActivePhoto] = useState(0)
  const [previewPhoto, setPreviewPhoto] = useState(false)
  const [notice, setNotice] = useState('')
  const afterClose = useRef<(() => void) | null>(null)
  const overlayChanged = useCallback((active: boolean) => {
    setExpanded(active)
    if (!active) { setActivePhoto(0); setPreviewPhoto(false); setNotice('') }
  }, [])
  const shop = { id: lunaStudioDemo.id, sellerProfileId: listing.seller.id, username: 'luna-studio-demo', shopName: lunaStudioDemo.name,
    category: lunaStudioDemo.category, description: lunaStudioDemo.tagline, imageUrl: lunaStudioDemo.image, emailVerified: true }
  const localListing: Listing = { ...listing, shop: { id: shop.id, username: shop.username, shopName: shop.shopName }, inventoryStatus: 'in_stock', preferredFulfillment: 'ON_CAMPUS', preferredPaymentMode: 'uu_pay', meetingArea: 'ON_CAMPUS' }
  const localAction = async () => setNotice('This is a local example. Close the product details, then select this product to explore its transaction.')
  return <div className={styles.exampleProduct}>
    {renderPublishedListingCard({ listing: localListing, marketLayout: true, inIdentityDetail: true, demo: true, opaqueMediaEntrance: true,
      identity: { shop, avatar: shop.imageUrl, profileError: false, ratingError: false, summary: { subjectType: 'shop', subjectId: shop.id, averageRating: Number(lunaStudioDemo.figures?.rating ?? 0), reviewCount: lunaStudioDemo.figures?.reviews ?? 0 } },
      afterClose, canInteract: true, signedIn: false, overlayActive: expanded, photoIndex, previewPhoto, setActivePhoto, setPreviewPhoto, overlayChanged,
      favoriteControl: <ListingFavoriteControl liked={favorite} onChange={setFavorite} />,
      reportControl: <ReportIconTrigger title="Report Product" triggerLabel="Report Shop Product" onClick={() => setNotice('Example only. No report was sent.')} />,
      messaging: { busy: false, error: '', contact: localAction },
      offerContext: { enabled: true, busy: false, disabled: false, label: 'Make New Offer', open: localAction, reason: '', error: '' },
      localNotice: <p role="status">{notice || 'Fictional shop and product · no real transaction.'}</p>,
    })}
    <ShiningButton variant="green" widthMode="full" onClick={onChoose}>Explore this transaction</ShiningButton>
  </div>
}

/** Same storefront header, backdrop, identity, rating and Market product renderer.
 * The full ShopPage controller is intentionally not mounted on a public example. */
export function WelcomeTransactionShopDetail({ onChoose, onBack }: { onChoose: (index: number) => void; onBack: () => void }) {
  const [liked, setLiked] = useState(false)
  const [notice, setNotice] = useState('')
  const shop = { name: lunaStudioDemo.name, category: lunaStudioDemo.category, description: lunaStudioDemo.tagline,
    about: lunaStudioDemo.about, imageUrl: lunaStudioDemo.image, emailVerified: true, uwoVerified: false, membershipTier: null, productCount: 2 }
  return <div className={styles.shopDetailExample}>
    <div className={detailStyles.marketHero} data-subject="shop">
      <ShopStorefrontBackdrop imageUrl={shop.imageUrl} />
      <div className={detailStyles.marketHeroIdentity}>
        <ShopStorefrontHero shop={shop} imageUrl={shop.imageUrl} publicDetail headingLevel="h4" showFavorite={false}
          ratingDisplay={<RatingStars rating={Number(lunaStudioDemo.figures?.rating ?? 0)} count={lunaStudioDemo.figures?.reviews ?? 0} emptyLabel="Example shop" />} />
      </div>
      <section className={detailStyles.marketHeroAbout}><div className={detailStyles.marketAboutHeading}><h2>About the Shop</h2></div><p>{shop.about}</p></section>
      <div className={detailStyles.marketHeroActions}>
        <ShiningButton variant="green" onClick={() => onChoose(2)}><MessageCircle size={19} aria-hidden="true" />Contact Shop</ShiningButton>
        <PulseHeart liked={liked} showCount={false} size={19} idleColor="#a3e8b1" likedColor="#5cdb83" pillColor="transparent" className={detailStyles.shopLikeHeart} label={liked ? 'Unlike Shop' : 'Like Shop'} onChange={setLiked} />
        <div className={detailStyles.marketReportAction}><ReportIconTrigger title="Report Shop" onClick={() => setNotice('Example only. No report was sent.')} /></div>
      </div>
    </div>
    <p className={styles.exampleNote} role="status">{notice || 'Example shop · illustrative rating and review count'}</p>
    <div className={styles.shopProducts}>{[2, 1].map(index => <ExampleShopProduct key={index} listing={demoShopProducts[index].listing} onChoose={() => onChoose(index)} />)}</div>
    <button type="button" className={styles.textAction} onClick={onBack}>Back to shop list</button>
  </div>
}
