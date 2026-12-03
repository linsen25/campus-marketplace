import { motion } from 'motion/react'
import { Search, MessagesSquare, MapPin, ShieldCheck } from 'lucide-react'

import styles from './homepage-listing-demo.module.css'
import { useHomeReducedMotion } from './use-home-reduced-motion'
import card from './welcome-demo-cards.module.css'
import { WelcomeResaleCard } from './welcome-resale-card'
import { WelcomeResaleGallery } from './welcome-resale-gallery'

export function HomepageListingDemo() {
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
      aria-labelledby="listing-demo-heading"
      data-home-section="listing-demo"
    >
      <motion.header
        data-demo-enter="heading"
        {...enter(0)}
        className={styles.heading}
      >
        <span className={styles.storyKicker}>Resale</span>
        <h2 id="listing-demo-heading">Give good things <span className={styles.resaleAccent}>a second life.</span></h2>
        <p>
          What you no longer need could be exactly what another student is looking for. From textbooks to furniture and everyday essentials, give your items a new home.
        </p>
      </motion.header>
      <motion.div data-demo-enter="video" {...enter(0.12)} className={styles.fullGallery}>
        <WelcomeResaleGallery />
      </motion.div>
      <div className={styles.productStoryRow}>
        <motion.div data-demo-enter="card" {...enter(0.12)}>
          <div className={card.cardShell}>
            <WelcomeResaleCard />
            <p className={styles.exampleLabel}>Example listing · fictional seller and sample rating</p>
          </div>
        </motion.div>
        <motion.div data-demo-enter="copy" {...enter(0.24)} className={styles.productStoryCopy}>
          <div className={styles.storyIntro}>
            <h3>Exchange on your own terms.</h3>
            <p>Buy what you need, sell what you no longer use, and keep useful things circulating around campus.</p>
          </div>
          <div className={styles.storyFeatures} data-story-variant="resale">
            <div className={styles.storyFeature}>
              <Search size={24} strokeWidth={1.7} aria-hidden="true" />
              <div><h4>Discover nearby</h4><p>From course textbooks to dorm furniture and electronics, find everyday essentials nearby and explore the details before contacting a seller.</p></div>
            </div>
            <div className={styles.storyFeature}>
              <MessagesSquare size={24} strokeWidth={1.7} aria-hidden="true" />
              <div><h4>Connect & negotiate</h4><p>Ask questions, make an offer and discuss the terms directly. Both sides can agree on the price and exchange arrangements before moving forward.</p></div>
            </div>
            <div className={styles.storyFeature}>
              <MapPin size={24} strokeWidth={1.7} aria-hidden="true" />
              <div><h4>Meet or receive</h4><p>Choose a campus meetup or delivery that works for both sides. Agree on how to receive the item instead of leaving the details to chance.</p></div>
            </div>
            <div className={styles.storyFeature}>
              <ShieldCheck size={24} strokeWidth={1.7} aria-hidden="true" />
              <div><h4>Trade with context</h4><p>Get to know the seller through their profile, verification and existing reviews. Check the listing details and report concerns when needed.</p></div>
            </div>
          </div>
          <div className={styles.storyClosing} data-story-variant="resale">
            <strong>Good finds. A stronger community.</strong>
          </div>
        </motion.div>
      </div>
    </section>
  )
}
