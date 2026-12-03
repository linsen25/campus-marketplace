import { gsap } from 'gsap'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'

import { useHomeReducedMotion } from './use-home-reduced-motion'
import styles from './welcome-resale-gallery.module.css'

// Local Pexels photography. Adapted from the user-supplied AccordionGallery
// (React Bits): flexGrow, tilt, fixed media size, grayscale and parallax.
const resaleSlides = [
  { file: 'uu-welcome-campus-7972653.jpg', label: 'Campus life', alt: 'Students walking together on a university campus', title: 'Buy what you need.', copy: 'Find everyday essentials within your campus community.' },
  { file: 'uu-welcome-books-25310186.jpg', label: 'Second life', alt: 'Books on display at an outdoor market', title: 'Give good things a second life.', copy: 'Help useful items find their next owner.' },
  { file: 'uu-welcome-flea-15101871.jpg', label: 'Community', alt: 'Shoppers browsing books and pottery at a flea market', title: 'Connect with your community.', copy: 'Discover new finds and meet people nearby.' },
  { file: 'uu-welcome-friends-7972647.jpg', label: 'Exchange', alt: 'Two students walking and discussing notes outdoors', title: 'Exchange on your own terms.', copy: 'Arrange a meetup or delivery that works for you.' },
] as const
const shopSlides = [
  { file: 'uu-welcome-maker-34132717.jpg', label: 'Create', alt: 'An independent vendor displaying handmade jewelry at an outdoor market', title: 'Start with something you love.', copy: 'Give your creativity a storefront of its own.' },
  { file: 'uu-welcome-crafts-37037744.jpg', label: 'Showcase', alt: 'Handmade crafts displayed at a small market stall', title: 'Make your products discoverable.', copy: 'Showcase what you make and give your shop an identity.' },
  { file: 'uu-welcome-market-33936691.jpg', label: 'Grow', alt: 'Shoppers browsing outdoor market stalls', title: 'Imagine your next campus pop-up.', copy: 'Our vision is to connect online shops with future campus markets.' },
] as const
const expandRatio = 0.62
export function WelcomeResaleGallery({ variant = 'resale' }: { variant?: 'resale' | 'shop' } = {}) {
  const slides = variant === 'shop' ? shopSlides : resaleSlides
  const count = slides.length
  const reduced = useHomeReducedMotion()
  const root = useRef<HTMLDivElement>(null)
  const panels = useRef<(HTMLButtonElement | null)[]>([])
  const media = useRef<(HTMLSpanElement | null)[]>([])
  const [selection, setSelection] = useState({ index: 0, delay: 2000 })
  const active = selection.index
  const select = (index: number) => setSelection({ index, delay: 5000 })
  const [width, setWidth] = useState(0)
  const [visible, setVisible] = useState(false)
  const [foreground, setForeground] = useState(false)
  const [keyboardFocus, setKeyboardFocus] = useState(false)
  useEffect(() => {
    const el = root.current
    if (!el) return
    const measure = () => setWidth(el.clientWidth)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    const io = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting && entry.intersectionRatio >= .25), { threshold: [.25] })
    io.observe(el)
    const update = () => setForeground(!document.hidden)
    update()
    document.addEventListener('visibilitychange', update)
    return () => { ro.disconnect(); io.disconnect(); document.removeEventListener('visibilitychange', update) }
  }, [])
  useEffect(() => {
    if (!width) return
    const size = Math.max(140, (width - (width < 520 ? 6 : 10) * (count - 1)) * expandRatio * 1.22)
    const grow = expandRatio * (count - 1) / (1 - expandRatio)
    const duration = reduced === false && visible && foreground ? .6 : 0
    const tl = gsap.timeline()
    panels.current.forEach((panel, i) => {
      if (!panel) return
      const selected = i === active
      tl.to(panel, { flexGrow: selected ? grow : 1, rotateY: width < 520 || selected ? 0 : i < active ? 5 : -5, '--ag-dim': selected ? 0 : .35, duration, ease: 'power3.out' }, 0)
      const image = media.current[i]
      if (image) tl.to(image, { width: width < 520 ? '100%' : size, xPercent: -50, yPercent: -50, x: width < 520 || selected ? 0 : Math.max(-1.5, Math.min(1.5, active - i)) * size * .03, filter: `grayscale(${selected ? 0 : 1})`, duration, ease: 'power3.out' }, 0)
    })
    return () => { tl.kill() }
  }, [active, width, reduced, visible, foreground, count])
  useEffect(() => {
    if (reduced !== false || !visible || !foreground || keyboardFocus) return
    const timer = window.setTimeout(() => setSelection(current => ({ index: (current.index + 1) % count, delay: 2000 })), selection.delay)
    return () => window.clearTimeout(timer)
  }, [selection, reduced, visible, foreground, keyboardFocus, count])
  const current = slides[active]
  return <div className={styles.galleryWrap} data-welcome-resale-gallery={variant === 'resale' ? true : undefined} data-welcome-shop-gallery={variant === 'shop' ? true : undefined} data-gallery-variant={variant} onPointerDown={() => setKeyboardFocus(false)} onFocusCapture={e => { if (e.target.matches(':focus-visible')) setKeyboardFocus(true) }} onBlurCapture={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setKeyboardFocus(false) }}>
    <div ref={root} className={styles.gallery} role="group" aria-label={variant === 'shop' ? 'Independent market stall photography' : 'Campus life photography'}>
      {slides.map((item, i) => <button key={item.file} ref={el => { panels.current[i] = el }} type="button" className={styles.panel} data-active={i === active} aria-pressed={i === active} aria-label={item.label} onFocus={e => { if (e.currentTarget.matches(':focus-visible')) select(i) }} onClick={() => select(i)} onKeyDown={e => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); const next = (i + (e.key === 'ArrowRight' ? 1 : count - 1)) % count; select(next); panels.current[next]?.focus() } }}>
        <span className={styles.frame}><span ref={el => { media.current[i] = el }} className={styles.media}>
          {/* eslint-disable-next-line @next/next/no-img-element -- Local licensed stock asset. */}
          <img src={`/static/images/${item.file}`} alt={item.alt} draggable={false} loading="lazy" decoding="async" />
        </span><span className={styles.overlay} aria-hidden="true" /></span>
        <span className={styles.label} aria-hidden="true">{item.label}</span>
      </button>)}
    </div>
    <div className={styles.caption} aria-live={keyboardFocus || reduced === true ? 'polite' : 'off'}>
      <AnimatePresence initial={false} mode="wait">
        <motion.div key={current.file} initial={reduced !== false ? false : { opacity: 0, x: -18 }} animate={{ opacity: 1, x: 0 }} exit={reduced !== false ? { opacity: 1 } : { opacity: 0, x: 18 }} transition={{ duration: reduced === false ? .22 : 0 }}>
          <strong>{current.title}</strong><p>{current.copy}</p>
        </motion.div>
      </AnimatePresence>
    </div>
    <div className={styles.controls} aria-hidden="true">
      <div className={styles.dots}>{slides.map((item, i) => <span key={item.file} data-active={i === active || undefined} />)}</div>
      <span className={styles.counter}>0{active + 1} / 0{count}</span>
    </div>
    <p className={styles.credit}>Illustrative campus and community photography.</p>
  </div>
}
