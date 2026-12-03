import { BadgeCheck, CreditCard, Flag, Handshake, Lock, MapPin, ShieldCheck, Users } from 'lucide-react'
import { motion, useScroll, useTransform } from 'motion/react'
import { useRef } from 'react'
import type { PointerEvent, ReactNode } from 'react'

import { PublicIdentityBadge } from '@/components/shops/public-identity-badge'
import layout from './homepage-listing-demo.module.css'
import { useHomeReducedMotion } from './use-home-reduced-motion'
import styles from './welcome-community.module.css'

const photos = {
  campus: ['uu-welcome-campus-7972653.jpg', 'Students walking together on a university campus'],
  maker: ['uu-welcome-maker-34132717.jpg', 'An independent vendor displaying handmade jewelry at an outdoor market'],
  crafts: ['uu-welcome-crafts-37037744.jpg', 'Handmade crafts displayed at a small market stall'],
  market: ['uu-welcome-market-33936691.jpg', 'Shoppers browsing outdoor market stalls'],
  books: ['uu-welcome-books-25310186.jpg', 'People browsing goods at an outdoor town market'],
} as const

/** Stock photography illustrates the setting, not an actual UU user or event. */
export function WelcomePhoto({ name }: { name: keyof typeof photos }) {
  const [file, alt] = photos[name]
  // eslint-disable-next-line @next/next/no-img-element -- Local, size-limited stock asset; no third-party runtime request.
  return <img src={`/static/images/${file}`} alt={alt} loading="lazy" decoding="async" draggable={false} />
}

const vision = [
  { number: '01', name: 'books', label: 'Reuse', title: 'Give things a second life.', copy: 'Make everyday campus living more affordable and keep useful things in circulation.' },
  { number: '02', name: 'maker', label: 'Create', title: 'Turn ideas into opportunities.', copy: 'Give student entrepreneurs a place to share what they make and grow their own businesses.' },
  { number: '03', name: 'market', label: 'Connect', title: 'Bring commerce to campus.', copy: 'Imagine discovering a student-run shop online, then visiting its booth at a future campus market.' },
] as const

// Scroll Reveal-inspired treatment, using the existing Motion dependency.
function VisionStatement() {
  const target = useRef<HTMLDivElement>(null)
  const reduced = useHomeReducedMotion()
  const { scrollYProgress } = useScroll({ target, offset: ['start 0.95', 'end 0.45'] })
  const first = useTransform(scrollYProgress, [0, .45], [.55, 1])
  const second = useTransform(scrollYProgress, [.15, .7], [.55, 1])
  const third = useTransform(scrollYProgress, [.35, 1], [.55, 1])
  return <div ref={target} className={styles.statement}>
    <motion.p style={reduced === false ? { opacity: first } : undefined}>We believe good things deserve a second life.</motion.p>
    <motion.p style={reduced === false ? { opacity: second } : undefined}>Small ideas deserve a place to grow.</motion.p>
    <motion.p style={reduced === false ? { opacity: third } : undefined}>And every exchange can bring us closer together.</motion.p>
  </div>
}

export function WelcomeVision() {
  const reduced = useHomeReducedMotion()
  return <section className={layout.section} data-home-section="vision" aria-labelledby="welcome-vision-heading">
    <header className={layout.heading}>
      <span className={layout.storyKicker}>Our vision</span>
      <h2 id="welcome-vision-heading">More than a marketplace. <span className={layout.resaleAccent}>A campus connected.</span></h2>
      <p>Connecting everyday campus life, student entrepreneurship and the future of local commerce.</p>
    </header>
    <VisionStatement />
    <div className={styles.visionGrid}>{vision.map(({ number, name, label, title, copy }, index) => <motion.article key={label} className={styles.editorial} initial={reduced === false ? { opacity: .7, y: 16 } : false} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: .15 }} transition={{ duration: reduced === false ? .45 : 0, delay: reduced === false ? index * .08 : 0 }}>
      <figure className={styles.storyPhoto}><WelcomePhoto name={name} /></figure>
      <div className={styles.storyCopy}><span className={styles.storyLabel} data-vision-kind={label.toLowerCase()}>{number} — {label}</span><h3>{title}</h3><p>{copy}</p></div>
    </motion.article>)}</div>
    <p className={styles.finePrint}>Illustrative market photography · a vision for future campus commerce, not a current UU event. Campus booth partnerships, locations and schedules are future plans, not current services. UU is independent and does not claim university endorsement.</p>
  </section>
}

// Magic Bento-inspired pointer lighting. No particles, tilt, magnetic movement or global listeners.
function TrustTile({ children, className = '', id }: { children: ReactNode; className?: string; id?: string }) {
  const reduced = useHomeReducedMotion()
  const move = (event: PointerEvent<HTMLElement>) => {
    if (reduced !== false || event.pointerType !== 'mouse') return
    const bounds = event.currentTarget.getBoundingClientRect()
    event.currentTarget.style.setProperty('--light-x', `${event.clientX - bounds.left}px`)
    event.currentTarget.style.setProperty('--light-y', `${event.clientY - bounds.top}px`)
  }
  return <article id={id} className={`${styles.tile} ${className}`} onPointerMove={move}>{children}</article>
}

export function WelcomeTrust() {
  return <section className={layout.section} data-home-section="trust" aria-labelledby="welcome-trust-heading">
    <header className={layout.heading}><span className={layout.storyKicker}>Safety &amp; trust</span><h2 id="welcome-trust-heading">Built for connection. <span className={layout.resaleAccent}>Designed with care.</span></h2><p>Our approach to a more transparent, responsible exchange.</p></header>
    <div className={styles.trustGrid}>
      <TrustTile className={styles.identityTile} id="welcome-verification">
        <BadgeCheck className={styles.tileIcon} size={28} aria-hidden="true" />
        <h3>Know who you&apos;re trading with.</h3>
        <div className={styles.identityExample}>
          <div className={styles.identityRow}><span className={styles.avatar}><Users size={24} aria-hidden="true" /></span><div><strong>Community member</strong><span>Illustrative verification states</span></div></div>
          <div className={styles.badges}><PublicIdentityBadge emailVerified /><PublicIdentityBadge uwoVerified /></div>
        </div>
        <p>Western email verification helps identify members of the campus community. A badge is not a guarantee of identity or transaction safety.</p>
      </TrustTile>
      <TrustTile className={styles.privacyTile}>
        <Lock className={styles.tileIcon} size={28} aria-hidden="true" /><h3>Private by design.</h3>
        <div className={styles.privacyArt} aria-hidden="true"><div className={styles.orbit}><span /><span /><span /><span /><div className={styles.lockCore}><Lock size={36} strokeWidth={1.6} /></div></div></div>
        <p>Transaction details are shared according to participant permissions.</p>
      </TrustTile>
      <TrustTile className={styles.reportTile} id="welcome-reporting">
        <Flag className={styles.tileIcon} size={28} aria-hidden="true" /><h3>Report concerns.</h3>
        <p>Use the reporting options on products, shops or reviews where available. Reports can support moderation; they do not guarantee an outcome.</p>
      </TrustTile>
      <TrustTile className={styles.agreementTile} id="welcome-agreements">
        <Handshake className={styles.tileIcon} size={28} aria-hidden="true" /><h3>Clear agreements.</h3>
        <div className={styles.agreementTerms}>{[{ Icon: Handshake, title: 'Price' }, { Icon: CreditCard, title: 'Payment' }, { Icon: MapPin, title: 'Fulfillment' }].map(({ Icon, title }) => <span key={title}><Icon size={19} aria-hidden="true" />{title}</span>)}</div>
        <p>Agree on price, payment and fulfillment before an exchange. Meet in a suitable public location when arranging an in-person exchange.</p>
      </TrustTile>
      <TrustTile className={styles.paymentTile} id="welcome-payments">
        <div className={styles.paymentHeader}><strong className={styles.stripeWord}>Stripe</strong><div><h3>Online payment integration</h3><span>Third-party payment infrastructure · currently in testing</span></div><ShieldCheck className={styles.paymentIcon} size={32} aria-hidden="true" /></div>
        <p>Payment features are being introduced in stages. Stripe provides payment infrastructure; it does not guarantee every transaction or eliminate all risks. Direct Interac integration and automated Shop subscription billing are not yet available.</p>
      </TrustTile>
    </div>
  </section>
}
