import { motion } from 'motion/react'
import { Store, Boxes, ChartNoAxesCombined, Star } from 'lucide-react'

import { WelcomeResaleGallery } from './welcome-resale-gallery'
import styles from './homepage-listing-demo.module.css'
import { useHomeReducedMotion } from './use-home-reduced-motion'
import { WelcomeShopDemoCard } from './welcome-shop-demo-card'

export function HomepageShopDemo({ onExploreShop }: { onExploreShop?: () => void } = {}) {
  const reduced = useHomeReducedMotion()
  const enter = (delay: number) => ({
    initial: reduced === true ? (false as const) : { opacity: 0, y: 24 },
    whileInView: { opacity: 1, y: 0 },
    viewport: { once: true, amount: 0.15 },
    transition: {
      duration: reduced === false ? 0.5 : 0,
      delay: reduced === false ? delay : 0,
      ease: 'easeOut' as const,
    },
  })
  return (
    <section
      className={styles.section}
      aria-labelledby="shop-demo-heading"
      data-home-section="shop-demo"
    >
      <motion.header
        className={styles.heading}
        data-demo-enter="heading"
        {...enter(0)}
      >
        <span className={`${styles.storyKicker} ${styles.shopAccent}`}>Shop</span>
        <h2 id="shop-demo-heading">Small ideas. <span className={styles.shopAccent}>Your own business.</span></h2>
        <p>
          Turn your creativity into something of your own. Build a storefront, showcase your products, and grow with your campus community.
        </p>
      </motion.header>
      <motion.div data-demo-enter="video" {...enter(0.12)} className={styles.fullGallery}>
        <WelcomeResaleGallery variant="shop" />
      </motion.div>
      <div className={styles.productStoryRow}>
        <motion.div data-demo-enter="card" {...enter(0.12)}>
          <WelcomeShopDemoCard onOpen={onExploreShop} />
        </motion.div>
        <motion.div data-demo-enter="copy" {...enter(0.24)} className={styles.productStoryCopy}>
          <div className={styles.storyIntro}>
            <h3>Create your own storefront.</h3>
            <p>Turn a side project, handmade goods or curated finds into a recognizable campus-facing business.</p>
          </div>
          <div className={styles.storyFeatures} data-story-variant="shop">
            <div className={styles.storyFeature}>
              <Store size={24} strokeWidth={1.7} aria-hidden="true" />
              <div><h4>Your own identity</h4><p>Give your business a name and a storefront of its own. Share a dedicated place where customers can browse what you make or sell.</p></div>
            </div>
            <div className={styles.storyFeature}>
              <Boxes size={24} strokeWidth={1.7} aria-hidden="true" />
              <div><h4>Products & inventory</h4><p>Organize products and keep track of stock in one place, so customers can see what is available before starting a conversation.</p></div>
            </div>
            <div className={styles.storyFeature}>
              <ChartNoAxesCombined size={24} strokeWidth={1.7} aria-hidden="true" />
              <div><h4>Business insights</h4><p>See how your shop is doing through its sales and business insights. Use your own results to make better decisions about what to offer next.</p></div>
            </div>
            <div className={styles.storyFeature}>
              <Star size={24} strokeWidth={1.7} aria-hidden="true" />
              <div><h4>Customer reviews</h4><p>Build a reputation through feedback from completed exchanges. Give future customers more context when deciding whether to buy from your shop.</p></div>
            </div>
          </div>
          <div className={styles.storyClosing} data-story-variant="shop">
            <strong>Start online. Grow into future campus pop-ups.</strong>
            <p className={styles.note}>Shop is designed as a paid membership; automated subscription billing is not yet available.</p>
          </div>
        </motion.div>
      </div>
    </section>
  )
}
