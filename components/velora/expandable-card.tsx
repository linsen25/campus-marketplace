'use client'

import ShiningButton from '@/components/animata/button/shining-button'
import cn from 'classnames'
import {
  AnimatePresence,
  motion,
  useIsPresent,
  useReducedMotion,
} from 'motion/react'
import type { CSSProperties, ReactNode } from 'react'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { listingLayoutTransition } from '@/lib/listing-layout-motion'
import { getScrollLockPadding } from '@/utils/browser'

import styles from './expandable-card.module.css'

interface ExpandableCardProps {
  title: string
  expandedTitle: string
  children: ReactNode
  media?: ReactNode
  expandedMedia?: ReactNode
  topAction?: ReactNode
  /** Opt-in Market layout; all other expandable consumers keep their geometry. */
  marketLayout?: boolean
  expandedMediaBelow?: ReactNode
  /** Receives the shared close lifecycle for overlays with a top-only action. */
  renderTopAction?: (close: () => void) => ReactNode
  primaryAction?: ReactNode
  /** Owner-only preview can use the shared modal without reserving a footer. */
  hideActions?: boolean
  /** Optional footer close presentation; local collapse authority stays here. */
  renderCloseAction?: (close: () => void) => ReactNode
  className?: string
  overlayClassName?: string
  overlayStyle?: CSSProperties
  onOverlayActiveChange?: (active: boolean) => void
  onIntentionalOpen?: () => void
  /** Optional external trigger when an owner action opens the shared preview. */
  restoreFocusTo?: HTMLElement | null
  /** Opt-in only: owner previews fade the returning media before it reaches its hidden source. */
  fadeReturningMedia?: boolean
  openOnMount?: boolean
  interactiveMedia?: boolean
  /** Optional non-product content; the shared geometry/motion stays unchanged. */
  collapsedContent?: ReactNode
  expandedEyebrow?: ReactNode
  triggerLabel?: string
  /** Opt-in visual prototype seam; omitted by real Marketplace cards. */
  visualRadius?: number
  /** Opt-in Welcome demo: avoid a transparent media handoff while opening. */
  opaqueMediaEntrance?: boolean
}

const prototypeMediaClip = (radius?: number): CSSProperties =>
  radius === undefined ? {} : { borderRadius: radius, overflow: 'hidden' }

// Keep the optional footer presentation separate from the card's motion state.
function renderCloseControl(
  close: () => void,
  renderAction?: (close: () => void) => ReactNode
) {
  if (renderAction) return renderAction(close)
  return (
    <ShiningButton
      variant="red"
      desktopAppearance={true}
      arrowDirection="left"
      onClick={close}
    >
      Close
    </ShiningButton>
  )
}

/** The actual expanded shell in a builder: no portal, mutations, or shared IDs. */
export function ExpandedCardPreview({
  title,
  expandedTitle,
  children,
  media,
  className,
  actions,
  topAction,
}: Pick<
  ExpandableCardProps,
  'children' | 'className' | 'expandedTitle' | 'media' | 'title' | 'topAction'
> & { actions?: ReactNode }) {
  return (
    <section
      className={cn(styles.dialog, className)}
      aria-label="Listing preview"
      data-listing-preview="true"
    >
      <div className={styles.scrollArea}>
        <div className={styles.media}>{media}</div>
        {topAction && <div className={styles.topAction}>{topAction}</div>}
        <div className={styles.info}>
          <p className={styles.price}>{title}</p>
          <h3 className={styles.title}>{expandedTitle}</h3>
          {children}
        </div>
      </div>
      {actions}
    </section>
  )
}

function ExpandableCardScrollArea({
  children,
  settled,
}: {
  children: ReactNode
  settled: boolean
}) {
  const isPresent = useIsPresent()
  const [scrolling, setScrolling] = useState(false)
  const scrollIdle = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => () => clearTimeout(scrollIdle.current), [])
  const showScrollbar = () => {
    clearTimeout(scrollIdle.current)
    setScrolling(true)
    scrollIdle.current = setTimeout(() => setScrolling(false), 650)
  }
  return (
    <div
      className={cn(
        styles.scrollArea,
        (!settled || !isPresent) && styles.scrollAreaTransitioning,
        scrolling && styles.scrollAreaScrolling
      )}
      onScroll={showScrollbar}
      onWheel={showScrollbar}
      onTouchMove={showScrollbar}
    >
      {children}
    </div>
  )
}

function SourcePrice({
  visible,
  reducedMotion,
  className,
  children,
}: {
  visible: boolean
  reducedMotion: boolean | null
  className: string
  children: ReactNode
}) {
  let duration = visible ? 0.16 : 0.12
  if (reducedMotion) duration = 0
  return (
    <motion.span
      className={className}
      data-slot="collapsed-price"
      initial={false}
      animate={{ opacity: visible ? 1 : 0 }}
      transition={{ duration, ease: 'easeOut' }}
      // Only the price overrides the hidden trigger during its opening fade.
      // The shared source image keeps its existing visibility handoff.
      style={{ visibility: 'visible' }}
    >
      {children}
    </motion.span>
  )
}

function ExpandedContentFade({
  closing,
  reducedMotion,
  entrance = false,
  className,
  children,
  marketInfo,
  marketActions,
}: {
  closing: boolean
  reducedMotion: boolean | null
  entrance?: boolean
  className: string
  children: ReactNode
  marketInfo?: boolean
  marketActions?: boolean
}) {
  let duration = entrance && !closing ? 0.18 : 0.14
  let delay = entrance && !closing ? 0.12 : 0
  if (reducedMotion) {
    duration = 0
    delay = 0
  }
  return (
    <motion.div
      className={className}
      data-market-info={marketInfo || undefined}
      data-market-actions={marketActions || undefined}
      initial={entrance ? { opacity: reducedMotion ? 1 : 0 } : false}
      animate={{ opacity: closing ? 0 : 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration, delay }}
    >
      {children}
    </motion.div>
  )
}

// Adapted from the supplied Velora source: preserve its shared layout IDs,
// media 320/32 spring, presence/backdrop transitions and keyboard focus cycle.
// Prices and the stable trigger are content, never shared layout geometry.
export function ExpandableCard({
  title,
  expandedTitle,
  children,
  media,
  expandedMedia = media,
  marketLayout = false,
  expandedMediaBelow,
  topAction,
  renderTopAction,
  primaryAction,
  hideActions = false,
  renderCloseAction,
  className,
  overlayClassName,
  overlayStyle,
  onOverlayActiveChange,
  onIntentionalOpen,
  restoreFocusTo,
  fadeReturningMedia = false,
  openOnMount = false,
  interactiveMedia = false,
  visualRadius,
  opaqueMediaEntrance = false,
  collapsedContent = title,
  expandedEyebrow = title,
  triggerLabel = `Open example listing: ${expandedTitle}, ${title}`,
}: ExpandableCardProps) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(false)
  const [mounted, setMounted] = useState(false)
  const [settled, setSettled] = useState(false)
  const [inlineMarketActions, setInlineMarketActions] = useState(false)
  const id = useId()
  const reducedMotion = useReducedMotion()
  const triggerRef = useRef<HTMLElement | null>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const requested = useRef(false)
  const [phase, setPhase] = useState<'idle' | 'open' | 'opening' | 'returning'>(
    'idle'
  )
  const [sourceVisible, setSourceVisible] = useState(true)
  const [returnRect, setReturnRect] = useState<DOMRect | null>(null)
  const sourceMediaRef = useRef<HTMLSpanElement>(null)
  const expandedMediaRef = useRef<HTMLDivElement>(null)
  const phaseRef = useRef(phase)
  phaseRef.current = phase
  const returnArmed = useRef(false)
  const handoffFrame = useRef<number>()
  const returnFrame = useRef<number>()
  const finishReturn = useCallback(() => {
    if (phaseRef.current !== 'returning' || !returnArmed.current) return
    returnArmed.current = false
    setSourceVisible(true)
    // Keep the returning image above the restored source for one full frame.
    handoffFrame.current = requestAnimationFrame(() => {
      setReturnRect(null)
      setPhase('idle')
      setActive(false)
    })
  }, [])
  const close = useCallback(() => {
    if (phaseRef.current === 'returning' || phaseRef.current === 'idle') return
    returnArmed.current = false
    setReturnRect(expandedMediaRef.current?.getBoundingClientRect() ?? null)
    setPhase('returning')
  }, [])
  useEffect(() => {
    if (phase !== 'returning') return undefined
    returnFrame.current = requestAnimationFrame(() => {
      setOpen(false)
      returnArmed.current = true
      const target = sourceMediaRef.current?.getBoundingClientRect()
      const from = expandedMediaRef.current?.getBoundingClientRect()
      const alreadyAtSource =
        target &&
        from &&
        ['left', 'top', 'width', 'height'].every(
          (key) =>
            Math.abs(
              (target[key as keyof DOMRect] as number) -
                (from[key as keyof DOMRect] as number)
            ) < 0.1
        )
      if (
        alreadyAtSource ||
        !target ||
        !expandedMediaRef.current ||
        reducedMotion ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ) {
        // Reduced motion resolves both representations to the same geometry.
        if (target) setReturnRect(target)
        finishReturn()
      } else {
        setReturnRect(target)
      }
    })
    return () => {
      if (returnFrame.current !== undefined)
        cancelAnimationFrame(returnFrame.current)
    }
  }, [phase, reducedMotion, finishReturn])
  useEffect(
    () => () => {
      if (handoffFrame.current !== undefined)
        cancelAnimationFrame(handoffFrame.current)
    },
    []
  )
  useEffect(() => {
    if (open && settled && phase === 'opening') setPhase('open')
  }, [open, phase, settled])
  useEffect(() => setMounted(true), [])
  useEffect(() => {
    if (!mounted || !openOnMount || requested.current) return
    requested.current = true
    setPhase('opening')
    setSourceVisible(false)
    onOverlayActiveChange?.(true)
    setSettled(
      Boolean(
        reducedMotion ||
          !media ||
          window.matchMedia('(prefers-reduced-motion: reduce)').matches
      )
    )
    setActive(true)
    setOpen(true)
  }, [mounted, openOnMount, onOverlayActiveChange, reducedMotion, media])

  // Keep the lock and focus trap through the closing animation, not just open.
  useEffect(() => {
    if (!active) return undefined
    const trigger = triggerRef.current
    const dialog = dialogRef.current
    const x = window.scrollX
    const y = window.scrollY
    const body = document.body
    const html = document.documentElement
    const previous = {
      overflow: body.style.overflow,
      paddingRight: body.style.paddingRight,
    }
    const oldOverflow = html.style.overflow
    const oldScrollBehavior = html.style.scrollBehavior
    const page = document.getElementById('__next')
    const wasInert = page?.hasAttribute('inert')
    const gutter = getScrollLockPadding()
    body.style.paddingRight = `${
      parseFloat(getComputedStyle(body).paddingRight) + gutter
    }px`
    body.style.overflow = 'hidden'
    html.style.overflow = 'hidden'
    page?.setAttribute('inert', '')
    dialog?.focus({ preventScroll: true })
    const onKeyDown = (event: KeyboardEvent) => {
      // A native FadingDialog (photo preview, review photo or another modal) owns its focus.
      if (marketLayout && document.querySelector('dialog[open]')) return
      if (event.key === 'Escape') {
        event.preventDefault()
        close()
        return
      }
      if (event.key !== 'Tab' || !dialog) return
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      )
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      const focused = document.activeElement
      if (!first || !dialog.contains(focused)) {
        event.preventDefault()
        ;(first ?? dialog).focus()
      } else if (event.shiftKey && (focused === first || focused === dialog)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && focused === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      Object.assign(body.style, previous)
      html.style.overflow = oldOverflow
      if (!wasInert) page?.removeAttribute('inert')
      html.style.scrollBehavior = 'auto'
      window.scrollTo(x, y)
      ;(restoreFocusTo ?? trigger)?.focus({ preventScroll: true })
      html.style.scrollBehavior = oldScrollBehavior
      onOverlayActiveChange?.(false)
    }
  }, [active, onOverlayActiveChange, close, restoreFocusTo, marketLayout])

  // Market desktop actions belong at the bottom of the information column.
  // Mobile retains the shared footer outside the scrolling content.
  useEffect(() => {
    if (!marketLayout || !open || hideActions) {
      setInlineMarketActions(false)
      return undefined
    }
    const query = window.matchMedia('(min-width: 768px)')
    const update = () => setInlineMarketActions(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [marketLayout, open, hideActions])

  const spring = listingLayoutTransition(reducedMotion)
  // Multi-photo media has native buttons. Avoid nesting those inside a button;
  // the source geometry and every shared-media animation remain unchanged.
  const Trigger = interactiveMedia ? 'div' : 'button'
  const expandedMediaSlot = media && (
    <motion.div
      ref={expandedMediaRef}
      layoutId={
        phase === 'returning' ? undefined : `media-${id}`
      }
      style={{
        borderRadius: visualRadius,
        visibility:
          phase === 'returning' ? 'hidden' : undefined,
      }}
      transition={spring}
      className={cn(
        styles.media,
        opaqueMediaEntrance && phase === 'opening' && styles.opaqueOpeningMedia
      )}
      onLayoutAnimationComplete={() => {
        if (phaseRef.current === 'opening') {
          setSettled(true)
          setPhase('open')
        }
      }}
    >
      {expandedMedia}
    </motion.div>
  )
  return (
    <>
      <Trigger
        ref={(node: HTMLButtonElement | HTMLDivElement | null) => {
          triggerRef.current = node
        }}
        {...(interactiveMedia
          ? { role: 'button', tabIndex: 0 }
          : { type: 'button' as const })}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? `dialog-${id}` : undefined}
        aria-label={triggerLabel}
        data-slot="expandable-card"
        data-source-hidden={!sourceVisible ? 'true' : undefined}
        style={{
          visibility: !sourceVisible ? 'hidden' : undefined,
          borderRadius: visualRadius,
        }}
        className={cn(styles.trigger, className)}
        onKeyDown={(event) => {
          if (
            interactiveMedia &&
            event.target === event.currentTarget &&
            (event.key === 'Enter' || event.key === ' ')
          ) {
            event.preventDefault()
            event.currentTarget.click()
          }
        }}
        onClick={() => {
          if (open) return
          setPhase('opening')
          setSourceVisible(false)
          onOverlayActiveChange?.(true)
          setSettled(
            Boolean(
              reducedMotion ||
                !media ||
                window.matchMedia('(prefers-reduced-motion: reduce)').matches
            )
          )
          setActive(true)
          setOpen(true)
          onIntentionalOpen?.()
        }}
      >
        {media && (
          <span
            ref={sourceMediaRef}
            className={styles.media}
            style={{ borderRadius: visualRadius }}
          >
            <motion.span
              layoutId={phase === 'returning' ? undefined : `media-${id}`}
              // The source is always static. Rejoining the shared ID after the
              // handoff must not replay the expanded projection on this image.
              transformTemplate={() => 'none'}
              transition={spring}
              style={{
                display: 'block',
                width: '100%',
                height: '100%',
                ...prototypeMediaClip(visualRadius),
              }}
            >
              {media}
            </motion.span>
          </span>
        )}
        <SourcePrice
          className={styles.price}
          visible={sourceVisible}
          reducedMotion={reducedMotion}
        >
          {collapsedContent}
        </SourcePrice>
      </Trigger>
      {mounted &&
        createPortal(
          <>
            {phase === 'returning' && returnRect && media && (
              <motion.div
                layout={true}
                data-slot="returning-media"
                className={styles.media}
                animate={{ opacity: fadeReturningMedia ? 0 : 1 }}
                transition={{
                  layout: spring,
                  opacity: {
                    duration: reducedMotion ? 0 : 0.24,
                    ease: 'easeOut',
                  },
                }}
                style={{
                  position: 'fixed',
                  zIndex: 101,
                  pointerEvents: 'none',
                  borderRadius: visualRadius,
                  left: returnRect.left,
                  top: returnRect.top,
                  width: returnRect.width,
                  height: returnRect.height,
                  opacity: 1,
                }}
                onLayoutAnimationComplete={finishReturn}
              >
                {media}
              </motion.div>
            )}
            <AnimatePresence>
              {open && (
                <div
                  className={cn(styles.overlay, overlayClassName)}
                  style={overlayStyle}
                  data-slot="listing-overlay"
                >
                  <motion.div
                    className={styles.backdrop}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{
                      duration: reducedMotion ? 0 : 0.4,
                      ease: 'easeInOut',
                    }}
                    onClick={close}
                  />
                  <motion.div
                    layoutRoot={true}
                    initial={{ opacity: opaqueMediaEntrance ? 1 : 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    ref={dialogRef}
                    id={`dialog-${id}`}
                    transition={{
                      opacity: {
                        duration: reducedMotion ? 0 : 0.4,
                        ease: 'easeInOut',
                      },
                    }}
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby={`title-${id}`}
                    tabIndex={-1}
                    className={cn(styles.dialog, marketLayout && styles.marketDialog)}
                    data-market-product-detail={marketLayout || undefined}
                    style={{ borderRadius: visualRadius }}
                  >
                    {marketLayout && (topAction || renderTopAction) && (
                      <ExpandedContentFade
                        className={styles.marketHeader}
                        closing={phase === 'returning'}
                        reducedMotion={reducedMotion}
                      >
                        {renderTopAction ? renderTopAction(close) : topAction}
                      </ExpandedContentFade>
                    )}
                    <ExpandableCardScrollArea settled={settled}>
                      {marketLayout ? (
                        <div className={styles.marketMediaColumn} data-market-gallery>
                          {expandedMediaSlot}
                          {expandedMediaBelow}
                        </div>
                      ) : expandedMediaSlot}
                      {!marketLayout && (topAction || renderTopAction) && (
                        <ExpandedContentFade
                          className={styles.topAction}
                          closing={phase === 'returning'}
                          reducedMotion={reducedMotion}
                        >
                          {renderTopAction ? renderTopAction(close) : topAction}
                        </ExpandedContentFade>
                      )}
                      <ExpandedContentFade
                        className={styles.info}
                        marketInfo={marketLayout}
                        closing={phase === 'returning'}
                        reducedMotion={reducedMotion}
                        entrance={true}
                      >
                        {expandedEyebrow !== null && (
                          <p
                            className={styles.price}
                            data-slot="expanded-price"
                          >
                            {expandedEyebrow}
                          </p>
                        )}
                        <h3 id={`title-${id}`} className={styles.title}>
                          {expandedTitle}
                        </h3>
                        {children}
                        {marketLayout && inlineMarketActions && !hideActions && (
                          <ExpandedContentFade
                            className={cn(styles.actions, styles.marketInlineActions)}
                            marketActions
                            closing={phase === 'returning'}
                            reducedMotion={reducedMotion}
                          >
                            {renderCloseControl(close, renderCloseAction)}
                            {primaryAction}
                          </ExpandedContentFade>
                        )}
                      </ExpandedContentFade>
                    </ExpandableCardScrollArea>
                    {!hideActions && !(marketLayout && inlineMarketActions) && (
                      <ExpandedContentFade
                        className={styles.actions}
                        marketActions={marketLayout}
                        closing={phase === 'returning'}
                        reducedMotion={reducedMotion}
                      >
                        {renderCloseControl(close, renderCloseAction)}
                        {primaryAction}
                      </ExpandedContentFade>
                    )}
                  </motion.div>
                </div>
              )}
            </AnimatePresence>
          </>,
          document.body
        )}
    </>
  )
}
