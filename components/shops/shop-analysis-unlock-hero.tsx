import { BarChart3, Crown, Megaphone, Package, Store } from 'lucide-react'
import Image from 'next/legacy/image'

import ShiningButton from '@/components/animata/button/shining-button'

import styles from './shop-analysis-unlock-hero.module.css'

const benefits = [
  {
    title: 'Track Performance',
    description: 'Sales, revenue, and orders',
    Icon: BarChart3,
  },
  {
    title: 'Manage Products',
    description: 'Listings, inventory, and views',
    Icon: Package,
  },
  {
    title: 'Get Promotion Access',
    description: 'Create promotions to grow sales',
    Icon: Megaphone,
  },
] as const

/**
 * Presentation-only gate for a verified Pro Trial that has not yet provisioned
 * a Shop. It deliberately has no entitlement or analytics-data authority.
 */
export function ShopAnalysisUnlockHero({ onSetup }: { onSetup: () => void }) {
  return (
    <section
      className={styles.hero}
      aria-labelledby="shop-analysis-unlock-title"
    >
      <div className={styles.heroMain}>
        <div className={styles.copy}>
          <span className={styles.badge}>
            <Crown aria-hidden="true" size={15} />
            Pro Trial active
          </span>
          <h2 id="shop-analysis-unlock-title">Unlock Your Shop Analytics</h2>
          <p className={styles.description}>
            Set up your Shop to start managing products, tracking performance,
            and viewing real analytics with your Pro Trial.
          </p>
          <ShiningButton
            variant="purple"
            arrowDirection="right"
            onClick={onSetup}
          >
            <Store aria-hidden="true" size={17} />
            Set up your shop
          </ShiningButton>
        </div>
        <div className={styles.artwork}>
          <Image
            src="/static/images/shop-plans/shop-analysis-hero.png"
            alt="Two people reviewing Shop Analytics on a presentation board"
            width={1920}
            height={819}
            priority
            sizes="(max-width: 767px) 100vw, (max-width: 1023px) 46vw, 620px"
          />
        </div>
      </div>
      <ul className={styles.benefits} aria-label="Pro Trial features">
        {benefits.map(({ title, description, Icon }) => (
          <li key={title}>
            <Icon aria-hidden="true" size={18} />
            <span>
              <strong>{title}</strong>
              <small>{description}</small>
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
