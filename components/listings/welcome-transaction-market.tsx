import { useState } from 'react'
import type { Listing } from '@/types/listing'
import InfiniteGrid from '@/components/infinite-grid'
import ShiningButton from '@/components/animata/button/shining-button'
import { ShopCardPresentation } from '@/components/shops/shop-card-presentation'
import { recommendedShopsDemo } from '@/components/shops/recommended-shops-demo'
import { TEST_PICTURES } from '@/lib/fixtures/test-pictures'
import { WelcomeResaleCard, welcomeChairListing } from './welcome-resale-card'
import styles from './homepage-marketplace-story.module.css'
import directory from '@/components/shops/shop-detail-demo.module.css'

/** Local examples; no UUIDs or live API controllers. */
export const welcomeResaleListings: readonly Listing[] = [welcomeChairListing,
  { ...welcomeChairListing, id: 'welcome-demo-textbooks', title: 'Study book bundle', price: 3500, category: 'Textbooks & School', subcategory: 'Textbooks', photoUrls: [TEST_PICTURES.textbook], description: 'Illustrative textbooks for campus study.' },
  { ...welcomeChairListing, id: 'welcome-demo-lamp', title: 'Desk lamp', price: 1500, category: 'Home & Dorm', subcategory: 'Lighting & Decor', photoUrls: [TEST_PICTURES.deskLamp], description: 'Illustrative dorm desk lamp.' },
]
export function WelcomeTransactionMarket({ channel, onChooseResale, onChooseShop }: { channel: 'resale' | 'shop'; onChooseResale: (index: number) => void; onChooseShop: () => void }) {
  const [favorites, setFavorites] = useState<Record<string, boolean>>({})
  return <section className={styles.marketExample} aria-label={channel === 'resale' ? 'Example Resale Market' : 'Example Shop directory'}>
    <header className={styles.marketExampleHeading}><h4>{channel === 'resale' ? 'Resale' : 'All Shops'}</h4><span>Example Market</span></header>
    {channel === 'resale' ? <InfiniteGrid repeat={false} items={welcomeResaleListings.map((listing, index) => ({ id: listing.id, title: listing.title, customContent: <div className={styles.marketExampleEntry}><WelcomeResaleCard listing={listing} /><ShiningButton variant="purple" widthMode="full" onClick={() => onChooseResale(index)}>Explore listing</ShiningButton></div> }))} /> :
      <div className={directory.allShopsGrid} data-all-shops-grid="true">{recommendedShopsDemo.slice(0, 3).map(shop => <div key={shop.id} className={directory.demoEntry}><ShopCardPresentation demo shop={shop} favorite={Boolean(favorites[shop.id])} onFavorite={value => setFavorites(previous => ({ ...previous, [shop.id]: value }))} action={shop.id === 'demo-luna' ? <ShiningButton variant="green" widthMode="full" onClick={onChooseShop}>Go to shop</ShiningButton> : <small className={styles.exampleNote}>Example storefront</small>} /></div>)}</div>}
    <p className={styles.exampleNote}>{channel === 'resale' ? 'Choose any example listing to follow its transaction.' : 'Explore Luna Studio to follow a complete Shop transaction. Other storefronts illustrate the directory.'}</p>
  </section>
}
