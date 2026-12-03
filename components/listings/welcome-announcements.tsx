import { Megaphone, X } from 'lucide-react'
import { AnimatePresence } from 'framer-motion'
import { useState } from 'react'
import ShiningButton from '@/components/animata/button/shining-button'
import { FadingDialog } from '@/components/ui/fading-dialog'
import { welcomeAnnouncements } from '@/lib/welcome-announcements'
import styles from './welcome-announcements.module.css'

export function WelcomeAnnouncements({ textTriggerClassName }: { textTriggerClassName?: string } = {}) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const content = welcomeAnnouncements[active]
  const close = () => setOpen(false)
  return <>
    <button type="button" className={textTriggerClassName ?? styles.trigger} aria-label="UU announcements" title="UU announcements" aria-haspopup="dialog" aria-expanded={open} onClick={() => { setActive(0); setOpen(true) }}>{textTriggerClassName ? 'Announcements' : <Megaphone size={22} aria-hidden="true" />}</button>
    <AnimatePresence>{open && <FadingDialog key="welcome-announcements" className={styles.dialog} aria-label="Inside UU" onRequestClose={close} focusAtTop>
      <header className={styles.header}><span className={styles.symbol}><Megaphone size={22} aria-hidden="true" /></span><div><h2>Inside UU</h2><p>Product updates, our vision, and what&apos;s next.</p></div><button type="button" className={styles.close} aria-label="Close announcements" onClick={close}><X size={20} aria-hidden="true" /></button></header>
      <div className={styles.tabs} role="group" aria-label="Announcement sections">{welcomeAnnouncements.map((section, index) => <button type="button" key={section.id} aria-pressed={active === index} onClick={() => setActive(index)}>{section.label}</button>)}</div>
      <div className={styles.content} key={content.id}><h3>{content.heading}</h3><p>{content.intro}</p>{content.items.map(item => <section key={item.title}><h4>{item.title}</h4><p>{item.text}</p></section>)}</div>
      <footer className={styles.footer}><ShiningButton variant="purple" widthMode="full" showArrow={false} onClick={close}>Done</ShiningButton></footer>
    </FadingDialog>}</AnimatePresence>
  </>
}
