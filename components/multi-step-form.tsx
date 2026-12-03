'use client'
/* eslint jsx-a11y/no-noninteractive-tabindex: off -- Labelled native step scroll region supports keyboard scrolling. */

// Adapted from the user-supplied useLayouts Multi-Step Form source.
import {
  AnimatePresence,
  motion,
  MotionConfig,
  useReducedMotion,
} from 'motion/react'
import { useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import useMeasure from 'react-use-measure'
import ShiningButton from '@/components/animata/button/shining-button'
import styles from './multi-step-form.module.css'

export type WizardStep = {
  title: string
  description: string
  content: ReactNode
}
export default function MultiStepForm({
  steps,
  onContinue,
  onStepChange,
  publishAction,
  disabled = false,
  embedded = false,
  contentSizedDesktop = false,
  offerTheme,
  buttonVariant,
  controlledStep,
  hideFooter = false,
  progressLabel,
  naturalHeight = false,
}: {
  steps: WizardStep[]
  onContinue: (step: number) => Promise<boolean>
  onStepChange?: () => void
  publishAction: ReactNode
  disabled?: boolean
  embedded?: boolean
  contentSizedDesktop?: boolean
  offerTheme?: 'shop' | 'resale'
  buttonVariant?: 'green' | 'purple'
  controlledStep?: number
  hideFooter?: boolean
  progressLabel?: string
  naturalHeight?: boolean
}) {
  const [internalStep, setCurrentStep] = useState(0)
  const currentStep = controlledStep ?? internalStep
  const [continuing, setContinuing] = useState(false)
  const [direction, setDirection] = useState(1)
  const [ref, bounds] = useMeasure()
  const reduced = useReducedMotion()
  const heading = useRef<HTMLHeadingElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const scrollRegion = useRef<HTMLDivElement>(null)
  const previous = useRef(0)
  const advancing = useRef(false)
  useLayoutEffect(() => {
    if (previous.current === currentStep) return
    previous.current = currentStep
    onStepChange?.()
    const node = root.current
    if (controlledStep !== undefined)
      node?.closest('dialog')?.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
    else if (embedded)
      scrollRegion.current?.scrollTo({
        top: 0,
        behavior: 'instant' as ScrollBehavior,
      })
    else if (node) {
      const owner = node.closest<HTMLElement>(
        '[data-listing-creation-scroll], [data-home-main]'
      )
      if (owner)
        owner.scrollTop +=
          node.getBoundingClientRect().top - owner.getBoundingClientRect().top
      else
        window.scrollTo({
          top: Math.max(0, window.scrollY + node.getBoundingClientRect().top),
          behavior: 'instant' as ScrollBehavior,
        })
    }
    heading.current?.focus({ preventScroll: true })
  }, [currentStep, onStepChange, embedded, controlledStep])
  const nextStep = async () => {
    if (controlledStep !== undefined || disabled || advancing.current || currentStep === steps.length - 1)
      return

    advancing.current = true
    setContinuing(true)

    try {
      if (await onContinue(currentStep)) {
        setDirection(1)
        setCurrentStep((step) => step + 1)
      }
    } finally {
      advancing.current = false
      setContinuing(false)
    }
  }
  const travel = controlledStep === undefined ? direction : currentStep < previous.current ? -1 : 1
  const variants = {
    initial: (travel: number) => ({
      x: reduced ? '0%' : `${110 * travel}%`,
      opacity: reduced ? 1 : 0,
    }),
    animate: { x: '0%', opacity: 1 },
    exit: (travel: number) => ({
      x: reduced ? '0%' : `${-110 * travel}%`,
      opacity: reduced ? 1 : 0,
    }),
  }
  return (
    <MotionConfig
      reducedMotion="user"
      transition={{ duration: reduced ? 0 : 0.5, type: 'spring', bounce: 0 }}
    >
      <div
        className={`${styles.host} ${embedded ? styles.embedded : ''} ${
          contentSizedDesktop ? styles.contentSizedDesktop : ''
        }`}
        ref={root}
        data-multi-step-form={currentStep}
      >
        <div className={styles.card}>
          {/* The measured viewport already animates size. Projecting a second
              scale onto its ancestors would distort the measured content. */}
          <motion.div className={styles.frame} layout={!contentSizedDesktop && !naturalHeight}>
            <header className={styles.header}>
              <div>
                <h2 ref={heading} tabIndex={-1}>
                  {steps[currentStep].title}
                </h2>
                {!offerTheme && <p>{steps[currentStep].description}</p>}
              </div>
              <div
                className={styles.progress}
                role="progressbar"
                aria-label={progressLabel || (offerTheme ? "Offer progress" : "Listing creation progress")}
                aria-valuemin={1}
                aria-valuemax={steps.length}
                aria-valuenow={currentStep + 1}
              >
                {steps.map((step, index) => (
                  <span
                    key={step.title}
                    data-current={index === currentStep || undefined}
                  />
                ))}
              </div>
            </header>
            {offerTheme && (
              <div className={styles.offerStepStrip}>
                <span className={styles.offerStepNumber} aria-hidden="true">{currentStep + 1}</span>
                <span><strong>Step {currentStep + 1} of {steps.length}</strong>{' · '}{steps[currentStep].description.split(' · ').slice(1).join(' · ')}</span>
              </div>
            )}
            <motion.div
              animate={naturalHeight ? undefined : { height: bounds.height > 0 ? bounds.height : 'auto' }}
              ref={scrollRegion}
              role={embedded ? 'region' : undefined}
              aria-label={
                embedded ? `${steps[currentStep].title} content` : undefined
              }
              tabIndex={embedded ? 0 : undefined}
              data-listing-wizard-scroll={embedded || undefined}
              className={styles.viewport}
              transition={{
                type: 'spring',
                bounce: 0,
                duration: reduced ? 0 : 0.5,
              }}
            >
              <div ref={ref}>
                <div className={styles.content}>
                  <AnimatePresence
                    mode="popLayout"
                    initial={false}
                    custom={travel}
                  >
                    <motion.div
                      key={currentStep}
                      variants={variants}
                      initial="initial"
                      animate="animate"
                      exit="exit"
                      custom={travel}
                      className={styles.step}
                    >
                      {steps[currentStep].content}
                    </motion.div>
                  </AnimatePresence>
                </div>
              </div>
            </motion.div>
            {!hideFooter && (
            <footer className={styles.footer}>
              <ShiningButton
                variant={buttonVariant ?? (offerTheme === 'shop' ? 'green' : 'purple')}
                showArrow={!offerTheme}
                desktopAppearance
                arrowDirection="left"
                disabled={controlledStep !== undefined || currentStep === 0 || disabled || continuing}
                onClick={() => {
                  setDirection(-1)
                  setCurrentStep((step) => step - 1)
                }}
              >
                Back
              </ShiningButton>
              {currentStep === steps.length - 1 ? (
                <span className={styles.publishActionSlot}>
                  {publishAction}
                </span>
              ) : (
                <ShiningButton
                  variant={buttonVariant ?? (offerTheme === 'shop' ? 'green' : 'purple')}
                  showArrow={!offerTheme}
                  desktopAppearance
                  disabled={disabled || continuing}
                  loading={continuing}
                  onClick={nextStep}
                >
                  Continue
                </ShiningButton>
              )}
            </footer>
            )}
          </motion.div>
        </div>
      </div>
    </MotionConfig>
  )
}
