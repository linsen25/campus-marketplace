import { ArrowUpRight } from 'lucide-react'

import { footerSections } from './homepage-footer-content'
import { MarketBrandMark } from './market-brand-mark'
import { WelcomeAnnouncements } from './welcome-announcements'
import styles from './homepage-footer.module.css'

export function HomepageFooter() {
  return (
    <footer className={styles.footer} aria-label="About Usual & Unusual">
      <div className={styles.content}>
        <div className={styles.intro}>
          <div><p className={styles.tagline}>Good finds.<br /><span>Great connections.</span></p><p className={styles.description}>Built for the Western community.</p></div>
          <a className={styles.explore} href="#welcome-transaction">Explore UU <ArrowUpRight size={20} aria-hidden="true" /></a>
        </div>
        <nav className={styles.columns} aria-label="Welcome footer navigation">
          {footerSections.map((section) => (
            <section key={section.id} aria-labelledby={`homepage-footer-${section.id}`}>
              <h2 id={`homepage-footer-${section.id}`}>{section.title}</h2>
              <ul className={styles.items}>
                {section.items.map((item) => (
                  <li key={item.title}>{'href' in item ? <a href={item.href}>{item.title}</a> : <WelcomeAnnouncements textTriggerClassName={styles.announcementLink} />}</li>
                ))}
              </ul>
            </section>
          ))}
          <section aria-labelledby="homepage-footer-legal"><h2 id="homepage-footer-legal">Legal</h2><p className={styles.legalNote}>Independent project for the Western community. Formal platform policies will be published before launch.</p></section>
        </nav>
        <div className={styles.brandRow}>
          <a href="#welcome-title" className={styles.brand}><MarketBrandMark /><span>Usual &amp; Unusual</span></a>
          <p>London, Ontario, Canada</p>
        </div>
        <div className={styles.wordmark} aria-hidden="true"><svg viewBox="0 0 1000 132" width="100%" role="presentation"><text x="500" y="108" textAnchor="middle" textLength="980" lengthAdjust="spacingAndGlyphs">Usual &amp; Unusual</text></svg></div>
        <div className={styles.legal}>
          <p>&copy; 2026 Usual &amp; Unusual</p>
          <p>Independent project. Not affiliated with Western University.</p>
          <a className={styles.back} href="#welcome-title">Back to welcome <ArrowUpRight size={16} aria-hidden="true" /></a>
        </div>
      </div>
    </footer>
  )
}
