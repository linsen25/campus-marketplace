import { ArrowLeft, ImagePlus, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ExperienceRating, Rating } from 'react-advanced-rating'

import ShiningButton from '@/components/animata/button/shining-button'
import { FileDrop } from '@/components/velora/file-drop'
import { AccessibleAction } from '@/components/accessible-action'
import { ReviewCard } from '@/components/reviews/review-card'
import { DialogActions } from '@/components/ui/dialog-actions'
import { DialogCloseButton } from '@/components/ui/dialog-close-button'
import { FadingDialog } from '@/components/ui/fading-dialog'
import {
  cancelReviewPhotoUpload,
  submitOrderReview,
  submitOrderReviewPair,
  uploadReviewPhoto,
} from '@/lib/reviews-api'
import type {
  ReviewDraft,
  ReviewEligibility,
  SavedReview,
  ReviewSubjectType,
} from '@/types/review'
import { REVIEW_COMMENT_MAX_LENGTH } from '@/types/review'

import styles from './review-composer.module.css'

type ReviewSection = {
  subjectType: ReviewSubjectType
  title: string
  eligibility: ReviewEligibility | undefined
}

export type ReviewOrderSummary = {
  id: string
  title: string
  imageUrl?: string
  sellerName: string
  sellerId?: string
  completedAt: string | null
  shopName?: string
  shopLogo?: string
  fulfillment?: 'on_campus' | 'delivery'
}

const serviceTags = {
  low: ['Slow Response', 'Poor Communication', 'Unfriendly', 'Unreliable', 'Poor Service'],
  mid: ['As Expected', 'Fair Service', 'Decent Communication', 'Room for Improvement'],
  high: ['Friendly', 'Fast Response', 'Great Communication', 'Helpful', 'Reliable', 'Great Service'],
}
const tags: Record<'seller' | 'shop' | 'product', Record<'low' | 'mid' | 'high', string[]>> = {
  seller: {
    low: ['Slow Response', 'Poor Communication', 'Unfriendly', 'Unreliable', 'Difficult Interaction'],
    mid: ['As Expected', 'Fair Experience', 'Decent Communication', 'Room for Improvement'],
    high: ['Friendly', 'Fast Response', 'Great Communication', 'Helpful', 'Reliable', 'Great Experience'],
  },
  shop: serviceTags,
  product: {
    low: ['Poor Quality', 'Not as Described', 'Damaged', 'Overpriced', 'Poor Condition', 'Disappointing'],
    mid: ['Fair Price', 'Acceptable Quality', 'As Expected', 'Decent Condition'],
    high: ['Great Quality', 'Great Value', 'As Described', 'Excellent Condition', 'Worth Buying', 'Would Recommend'],
  },
}

function group(subject: ReviewSubjectType) {
  return subject === 'resale_seller'
    ? 'seller'
    : subject === 'shop'
    ? 'shop'
    : 'product'
}

function ratingGroup(units: number | null): 'low' | 'mid' | 'high' {
  if (!units || units <= 4) return 'low'
  if (units <= 7) return 'mid'
  return 'high'
}

const experienceLabels = ['Terrible', 'Bad', 'Okay', 'Good', 'Excellent']

function ratingLabel(units: number | null) {
  if (!units) return 'Choosing rating'
  if (units <= 2) return 'Terrible'
  if (units <= 4) return 'Bad'
  if (units <= 6) return 'Okay'
  if (units <= 8) return 'Good'
  return 'Excellent'
}

export function reviewTagChoices(
  subjectType: ReviewSubjectType,
  ratingUnits: number | null,
  fulfillment?: ReviewOrderSummary['fulfillment']
) {
  const band = ratingUnits ? ratingGroup(ratingUnits) : 'mid'
  const extra = fulfillment === 'delivery'
    ? { high: ['Fast Delivery', 'Careful Delivery'], mid: ['Reasonable Delivery Time'], low: ['Slow Delivery', 'Poor Delivery Service'] }[band]
    : fulfillment === 'on_campus'
    ? { high: ['On Time', 'Smooth Handoff'], mid: ['Acceptable Meetup'], low: ['Late Arrival', 'Difficult Meetup'] }[band] : []
  return [...tags[group(subjectType)][band], ...(group(subjectType) === 'product' ? [] : extra)]
}

export function EmojiRatingInput({
  value,
  onChange,
  disabled,
}: {
  value: number | null
  onChange: (units: number) => void
  disabled?: boolean
}) {
  const [hover, setHover] = useState<number | null>(null)
  const shown = hover === null ? value : Math.round(hover * 2)
  return (
    <div className={styles.rating}>
      <ExperienceRating
        value={value ? value / 2 : 0}
        onChange={(next) => onChange(Math.round(next * 2))}
        precision={0.5}
        labels={experienceLabels}
        title="Rate your experience"
        showMoodLabel={false}
        onHoverChange={setHover}
        mascot
        variant="plain"
        disabled={disabled}
        size="md"
        animation="playful"
        celebrate="max"
        ratingProps={{
          color: '#f3c86b',
          inactiveColor: '#d1d5db',
          emptyStyle: 'outline',
          tooltip: true,
        }}
      />
      <output className={styles.ratingValue} aria-live="polite">
        {ratingLabel(shown)}
      </output>
    </div>
  )
}

export function ReviewQuickTags({
  subjectType,
  ratingUnits,
  fulfillment,
  value,
  onChange,
  disabled,
}: {
  subjectType: ReviewSubjectType
  ratingUnits: number | null
  fulfillment?: ReviewOrderSummary['fulfillment']
  value: string[]
  onChange: (tags: string[]) => void
  disabled?: boolean
}) {
  const choices = reviewTagChoices(subjectType, ratingUnits, fulfillment)
  return (
    <div className={styles.tags} aria-label="Optional review tags">
      {choices.map((tag) => {
        const active = value.includes(tag)
        return (
          <button
            key={tag}
            type="button"
            className={styles.tag}
            data-selected={active || undefined}
            aria-pressed={active}
            disabled={disabled}
            onClick={() =>
              onChange(
                active ? value.filter((item) => item !== tag) : [...value, tag]
              )
            }
          >
            {tag}
          </button>
        )
      })}
    </div>
  )
}

function emptyDraft(): ReviewDraft {
  return { ratingUnits: null, quickTags: [], comment: '' }
}

type StepDraft = ReviewDraft & { insertedTagText: Record<string, string> }
const freshDraft = (): StepDraft => ({ ...emptyDraft(), insertedTagText: {} })

export function ReviewComposer({ orderId, order, sections, onClose, onSubmitted, localExample }: {
  orderId: string
  order: ReviewOrderSummary
  sections: ReviewSection[]
  onClose: () => void
  onSubmitted: (subject: ReviewSubjectType) => void
  localExample?: { sellerAvatarUrl?: string }
}) {
  if (localExample && (!orderId.startsWith('welcome-demo-') || order.id !== orderId))
    throw new Error('Local example requires an isolated example order.')
  // Freeze the original eligible subject sequence while submitting. Eligibility
  // is still enforced by the server for every individual command.
  const [steps] = useState<ReviewSection[]>(() => {
    const eligible = sections.filter((section) => section.eligibility?.eligible && !section.eligibility.alreadyReviewed)
    return eligible
  })
  const [drafts, setDrafts] = useState(() => steps.map(freshDraft))
  const [step, setStep] = useState(0)
  const bodyRef = useRef<HTMLDivElement>(null)
  const [stepPhase, setStepPhase] = useState<'idle' | 'out' | 'in'>('idle')
  const nextStep = useRef<number | null>(null)
  const transitionLocked = useRef(false)

  const switchStep = (target: number) => {
    if (transitionLocked.current || target === step) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setStep(target)
      return
    }
    transitionLocked.current = true
    nextStep.current = target
    setStepPhase('out')
  }

  useEffect(() => {
    if (stepPhase === 'idle') return
    const timer = window.setTimeout(() => {
      if (stepPhase === 'out') {
        const target = nextStep.current
        nextStep.current = null
        if (target !== null) setStep(target)
        setStepPhase('in')
      } else {
        transitionLocked.current = false
        setStepPhase('idle')
      }
    }, stepPhase === 'out' ? 120 : 180)
    return () => window.clearTimeout(timer)
  }, [stepPhase])

  useLayoutEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0
  }, [step])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [submittedSubjects, setSubmittedSubjects] = useState<Set<ReviewSubjectType>>(() => new Set())
  const saved = useRef(new Set<ReviewSubjectType>())
  const commands = useRef(new Map<ReviewSubjectType, { digest: string; id: string }>())
  const lock = useRef(false)
  const [photos, setPhotos] = useState<File[]>([])
  const [photoUrls, setPhotoUrls] = useState<string[]>([])
  const [activePhoto, setActivePhoto] = useState(0)
  const [largePhoto, setLargePhoto] = useState(false)
  useEffect(() => {
    const urls = photos.map((file) => URL.createObjectURL(file))
    setPhotoUrls(urls)
    setActivePhoto(0)
    setLargePhoto(false)
    return () => urls.forEach((url) => URL.revokeObjectURL(url))
  }, [photos])
  const isPair = steps.length === 2 &&
    ((steps[0]?.subjectType === 'resale_seller' && steps[1]?.subjectType === 'resale_product') ||
      (steps[0]?.subjectType === 'shop' && steps[1]?.subjectType === 'shop_product'))
  const productIndex = steps.findIndex((item) => item.subjectType === 'shop_product' || item.subjectType === 'resale_product')
  const [remainingProduct] = useState(() => steps.length === 1 && productIndex === 0 && sections.some((item) =>
    item.subjectType === (steps[0].subjectType === 'shop_product' ? 'shop' : 'resale_seller') && item.eligibility?.alreadyReviewed === true
  ))
  const hasPhotoStep = isPair || remainingProduct
  const photoStep = hasPhotoStep && step === steps.length
  const section = steps[step]
  const draft = drafts[step]
  const stagedPhotoAction = useRef<string | null>(null)
  const uploadedPhotoAction = useRef<string | null>(null)
  const cancelStagedPhotos = async () => {
    if (localExample) return
    const actionId = stagedPhotoAction.current
    if (!actionId) return
    await cancelReviewPhotoUpload({ orderId, actionId })
    stagedPhotoAction.current = null
    uploadedPhotoAction.current = null
    const product = steps[productIndex]
    if (product) commands.current.delete(product.subjectType)
  }
  const changePhotoSelection = async (change: () => void) => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      await cancelStagedPhotos()
      change()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to change the staged photos. Retry the original submission.')
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  const close = () => {
    if (lock.current) return
    void cancelStagedPhotos().catch(() => { /* Server cleanup retains the retryable batch. */ })
    onClose()
  }
  const update = (next: StepDraft) => setDrafts((current) => current.map((value, index) => index === step ? next : value))
  const changeTags = (requested: string[], nextRating = draft.ratingUnits) => {
    let comment = draft.comment
    const insertedTagText = { ...draft.insertedTagText }
    const quickTags = draft.quickTags.filter((tag) => requested.includes(tag))
    for (const tag of draft.quickTags.filter((tag) => !requested.includes(tag))) {
      const inserted = insertedTagText[tag]
      const position = inserted ? comment.lastIndexOf(inserted) : -1
      if (position >= 0) comment = comment.slice(0, position) + comment.slice(position + inserted.length)
      delete insertedTagText[tag]
    }
    setError('')
    for (const tag of requested.filter((tag) => !draft.quickTags.includes(tag))) {
      if (quickTags.length >= 8) break
      if (!comment.includes(tag)) {
        const inserted = `${comment.trim() ? '  ' : ''}${tag}`
        if (comment.length + inserted.length > REVIEW_COMMENT_MAX_LENGTH) {
          setError(`Review text must be at most ${REVIEW_COMMENT_MAX_LENGTH} characters.`)
          continue
        }
        comment += inserted
        insertedTagText[tag] = inserted
      }
      quickTags.push(tag)
    }
    update({ ratingUnits: nextRating, quickTags, comment, insertedTagText })
  }
  const advance = async () => {
    if (transitionLocked.current) return
    if (lock.current || (!photoStep && (!section || !draft?.ratingUnits))) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      if (!photoStep && step < steps.length - 1) {
        switchStep(step + 1)
        return
      }
      if (!photoStep && hasPhotoStep) {
        switchStep(steps.length)
        return
      }
      if (localExample) {
        // The same rating, tags, comment and photo steps, with no upload,
        // UUID command generation, server receipt or persistent review.
        if (drafts.some(value => !value.ratingUnits)) throw new Error('Choose a rating for each example review.')
        for (const item of steps) onSubmitted(item.subjectType)
        onClose()
        return
      }
      if (hasPhotoStep) {
        const product = steps[productIndex]
        const productDraft = drafts[productIndex]
        if (!product || !productDraft?.ratingUnits)
          throw new Error('Choose a rating for the product.')
        const actionFor = (item: ReviewSection, value: StepDraft) => {
          const digest = JSON.stringify({ ratingUnits: value.ratingUnits, comment: value.comment, quickTags: value.quickTags })
          const current = commands.current.get(item.subjectType)
          if (current?.digest === digest) return current.id
          const next = { digest, id: crypto.randomUUID() }
          commands.current.set(item.subjectType, next)
          return next.id
        }
        const productAction = actionFor(product, productDraft)
        const productInput = { subjectType: product.subjectType as 'resale_product' | 'shop_product', ratingUnits: productDraft.ratingUnits, comment: productDraft.comment, quickTags: productDraft.quickTags, actionId: productAction }
        if (photos.length && uploadedPhotoAction.current !== productAction) {
          if (stagedPhotoAction.current && stagedPhotoAction.current !== productAction)
            throw new Error('Cancel the previous photo selection before starting another submission.')
          stagedPhotoAction.current = productAction
          for (let index = 0; index < photos.length; index += 1) {
            await uploadReviewPhoto({ orderId, subjectType: productInput.subjectType, actionId: productAction, slot: index + 1, file: photos[index] })
          }
          // If the final response is lost, retry the same immutable command;
          // do not re-upload after eligibility may already have been consumed.
          uploadedPhotoAction.current = productAction
        }
        if (isPair) {
          const service = steps[0]
          const serviceDraft = drafts[0]
          if (!service || !serviceDraft?.ratingUnits) throw new Error('Choose a rating for each review.')
          await submitOrderReviewPair({
            orderId,
            reviews: [
              { subjectType: service.subjectType as 'resale_seller' | 'shop', ratingUnits: serviceDraft.ratingUnits, comment: serviceDraft.comment, quickTags: serviceDraft.quickTags, actionId: actionFor(service, serviceDraft) },
              productInput,
            ],
            ...(photos.length ? { photoCount: photos.length } : {}),
          })
          saved.current.add(service.subjectType)
        } else {
          await submitOrderReview({ orderId, ...productInput, ...(photos.length ? { photoCount: photos.length } : {}) })
        }
        stagedPhotoAction.current = null
        uploadedPhotoAction.current = null
        saved.current.add(product.subjectType)
        setSubmittedSubjects(new Set(saved.current))
        for (const item of steps) onSubmitted(item.subjectType)
        onClose()
        return
      }
      for (let index = 0; index < steps.length; index += 1) {
        const item = steps[index]
        if (saved.current.has(item.subjectType)) continue
        const value = drafts[index]
        if (!value.ratingUnits) throw new Error('Choose a rating for each review.')
        const payload = { ratingUnits: value.ratingUnits, comment: value.comment, quickTags: value.quickTags }
        const digest = JSON.stringify(payload)
        let command = commands.current.get(item.subjectType)
        if (!command || command.digest !== digest) {
          command = { digest, id: crypto.randomUUID() }
          commands.current.set(item.subjectType, command)
        }
        await submitOrderReview({ orderId, subjectType: item.subjectType, ...payload, actionId: command.id })
        saved.current.add(item.subjectType)
        setSubmittedSubjects(new Set(saved.current))
        onSubmitted(item.subjectType)
      }
      onClose()
    } catch (failure) {
      setError(`${saved.current.size ? 'Some reviews were saved. Retry to submit the remaining reviews. ' : ''}${failure instanceof Error ? failure.message : 'Unable to submit your review.'}`)
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  const [sellerAvatar, setSellerAvatar] = useState<{ sellerId: string; url: string | null } | null>(null)
  const [failedImage, setFailedImage] = useState<string | null>(null)
  const seller = section?.subjectType === 'resale_seller'
  const sellerId = order.sellerId
  useEffect(() => {
    if (localExample || !seller || !sellerId) return
    const controller = new AbortController()
    void fetch(`/api/reviews/seller-avatar?id=${encodeURIComponent(sellerId)}`, {
      signal: controller.signal,
    }).then(async (response) => {
      if (!response.ok) return
      const result: { sellerId: string; avatarUrl: string | null } = await response.json()
      if (!controller.signal.aborted && result.sellerId === sellerId)
        setSellerAvatar({ sellerId, url: result.avatarUrl })
    }).catch(() => { /* Public avatar unavailable; retain the initials fallback. */ })
    return () => controller.abort()
  }, [seller, sellerId, localExample])
  const product = section?.subjectType === 'shop_product' || section?.subjectType === 'resale_product'
  const name = product ? order.title : seller ? order.sellerName : order.shopName || order.sellerName
  const image = product ? order.imageUrl : seller ? (localExample ? localExample.sellerAvatarUrl : sellerAvatar?.sellerId === sellerId ? sellerAvatar?.url : null) : order.shopLogo
  const stepLabel = (item: ReviewSection) => group(item.subjectType) === 'product' ? 'Product' : item.subjectType === 'shop' ? 'Shop' : 'User'
  const shopReview = sections.some(({ subjectType }) => subjectType === 'shop' || subjectType === 'shop_product')
  const reviewVariant = shopReview ? 'green' : 'purple'
  const disabled = busy || Boolean(section && submittedSubjects.has(section.subjectType))
  const composerClass = `${styles.dialog} ${styles.composer}${photoStep ? ` ${styles.photoComposer}` : ''}`
  const content = (<>
      <header className={styles.header}>
        <div><p>{localExample ? 'EXAMPLE ORDER' : 'YOUR ORDER'}</p><h3 id="review-composer-title">{localExample ? 'Review example' : `#${order.id.slice(0, 8).toUpperCase()}`}</h3></div>
        <div className={styles.headerProgress}>
          <span className={styles.completed}>Completed</span>
        <div className={styles.steps} aria-label="Review progress">
          {steps.map((item, index) => <div key={item.subjectType} data-active={index <= step || undefined} aria-current={index === step ? 'step' : undefined}><span aria-hidden="true" /><span className={styles.stepSr}>{stepLabel(item)}</span></div>)}
          {hasPhotoStep && <div data-active={photoStep || undefined} aria-current={photoStep ? 'step' : undefined}><span aria-hidden="true" /><span className={styles.stepSr}>Photos</span></div>}
        </div>
        </div>
        <DialogCloseButton className={styles.closeLight} disabled={busy} onClick={close} />
      </header>
      <div ref={bodyRef} className={styles.body} data-step-phase={stepPhase}>
        {photoStep ? <section className={styles.section} aria-label="Review photos">
          <div className={styles.subject}><ImagePlus size={56} aria-hidden="true" /><h4>Share your photos</h4><p>Show others what you received. Optional · Up to 6 photos</p></div>
          <div className={styles.photoCount}><strong>Photos</strong><span>{photos.length} / 6</span></div>
          <div className={styles.photoLayout}>
            <FileDrop inputId="review-preview-photos" inputLabel="Review photos" files={photos} showFiles={false} accept="image/jpeg,image/png,image/webp" disabled={busy || photos.length >= 6} onFiles={(files) => {
              void changePhotoSelection(() => {
                const valid = files.filter((file) => ['image/jpeg', 'image/png', 'image/webp'].includes(file.type) && file.size > 0 && file.size <= 3 * 1024 * 1024)
                setError(valid.length !== files.length ? 'Choose JPEG, PNG or WebP images up to 3 MB each.' : '')
                setPhotos((current) => [...current, ...valid].slice(0, 6))
              })
            }} />
            <div className={styles.photoDeck}>
              <div className={styles.photoSlots}>{Array.from({ length: 6 }, (_, index) => <div key={index} className={styles.photoSlot}>
                {photoUrls[index] ? <><button type="button" aria-label={`Preview photo ${index + 1}`} onClick={() => { setActivePhoto(index); setLargePhoto(true) }}><img src={photoUrls[index]} alt={`Photo ${index + 1}`} /></button><button type="button" className={styles.photoRemove} aria-label={`Remove photo ${index + 1}`} disabled={busy} onClick={() => void changePhotoSelection(() => setPhotos((current) => current.filter((_, i) => i !== index)))}><X size={12} /></button></> : <ImagePlus size={20} aria-hidden="true" />}
              </div>)}</div>
            </div>
          </div>
          {photoUrls.length > 0 && <AccessibleAction items={photoUrls.map((url, index) => ({ id: index, image: url }))} activeIndex={Math.min(activePhoto, photoUrls.length - 1)} cardWidth="100%" cardHeight="112px" disabled />}
          {largePhoto && photoUrls[activePhoto] && <div className={styles.photoLarge}><button type="button" onClick={() => setLargePhoto(false)}>Close preview</button><img src={photoUrls[activePhoto]} alt={`Photo ${activePhoto + 1}`} /></div>}
          <p className={styles.previewNotice}>Optional · JPEG, PNG or WebP · up to 3 MB each.</p>
        </section> : section && draft ? <section className={styles.section} aria-label={section.title}>
          <div className={styles.subject}>
            {image && failedImage !== image ? <img className={styles.avatar} src={image} alt="" onError={() => setFailedImage(image)} /> : <span className={styles.avatarFallback} aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>}
            <h4>{product ? 'How was the product?' : seller ? 'How was your experience with this user?' : 'How was your shopping experience?'}</h4>
            <p>{name}</p>
          </div>
          <EmojiRatingInput value={draft.ratingUnits} disabled={disabled} onChange={(ratingUnits) => {
            const choices = reviewTagChoices(section.subjectType, ratingUnits, order.fulfillment)
            changeTags(draft.quickTags.filter((tag) => choices.includes(tag)), ratingUnits)
          }} />
          <div className={styles.quickText}><strong>Quick Text</strong>
            {!draft.ratingUnits && <p>Choose a rating to refine suggestions.</p>}
            <ReviewQuickTags subjectType={section.subjectType} ratingUnits={draft.ratingUnits} fulfillment={order.fulfillment} value={draft.quickTags} disabled={disabled} onChange={changeTags} />
          </div>
          <label className={styles.field}>Comment <span>(Optional)</span>
            <textarea rows={3} maxLength={REVIEW_COMMENT_MAX_LENGTH} disabled={disabled} value={draft.comment}
              placeholder="Share your experience..."
              onChange={(event) => update({ ...draft, comment: event.target.value, insertedTagText: Object.fromEntries(Object.entries(draft.insertedTagText).filter(([, text]) => event.target.value.includes(text))) })} />
            <small>{draft.comment.length}/{REVIEW_COMMENT_MAX_LENGTH}</small>
          </label>
          {disabled && !busy && <p className={styles.submitted}>Review submitted.</p>}
        </section> : <p className={styles.unavailable}>No reviews are currently available for this order.</p>}
        {error && <p className={styles.error} role="alert">{error}</p>}
      </div>
      <footer className={styles.footer}>
        <div className={styles.stepActions}>
          {step > 0 && <ShiningButton variant={reviewVariant} desktopAppearance widthMode="full" showArrow={false} disabled={busy || stepPhase !== 'idle'} onClick={() => { if (photoStep) void changePhotoSelection(() => switchStep(step - 1)); else { setError(''); switchStep(step - 1) } }}>Back</ShiningButton>}
          <ShiningButton variant={reviewVariant} desktopAppearance widthMode="full" showArrow={false} loading={busy} disabled={busy || stepPhase !== 'idle' || (!photoStep && !draft?.ratingUnits)} onClick={() => void advance()}>{!photoStep && (step < steps.length - 1 || hasPhotoStep) ? 'Continue' : localExample ? 'Finish example' : 'Submit Review'}</ShiningButton>
        </div>
        <p className={styles.disclosure}>{localExample ? 'Example only. Text and photos stay in this browser view and are not submitted.' : 'Your review will be public and cannot be edited.'}</p>
      </footer>
    </>)
  if (localExample) return <section className={composerClass} data-review-channel={shopReview ? 'shop' : 'resale'} data-review-example="true" aria-labelledby="review-composer-title">{content}</section>
  return <FadingDialog className={composerClass} data-review-channel={shopReview ? 'shop' : 'resale'} aria-labelledby="review-composer-title" onRequestClose={close} focusAtTop dismissOnBackdrop={!busy}>{content}</FadingDialog>
}

export function ReviewViewer({
  orderId,
  reviews,
  onClose,
}: {
  orderId: string
  reviews: SavedReview[]
  onClose: () => void
}) {
  const [historyEntry] = useState(() => ({ reviewView: true, orderId }))
  const closedByHistory = useRef(false)
  useEffect(() => {
    window.history.pushState(historyEntry, '')
    const back = () => {
      closedByHistory.current = true
      onClose()
    }
    window.addEventListener('popstate', back)
    return () => window.removeEventListener('popstate', back)
  }, [historyEntry, onClose])
  const close = () => {
    const state = window.history.state as {
      reviewView?: boolean
      orderId?: string
    } | null
    if (
      !closedByHistory.current &&
      state?.reviewView &&
      state.orderId === orderId
    ) {
      window.history.back()
      return
    }
    onClose()
  }
  return (
    <FadingDialog
      className={styles.dialog}
      aria-labelledby="review-viewer-title"
      onRequestClose={close}
      focusAtTop
    >
      <header className={styles.header}>
        <button type="button" className={styles.back} onClick={close}>
          <ArrowLeft size={18} aria-hidden="true" /> Back
        </button>
        <div>
          <h3 id="review-viewer-title">Your Review</h3>
          <p>Submitted reviews are public and cannot be edited.</p>
        </div>
        <DialogCloseButton onClick={close} />
      </header>
      <div className={styles.body} aria-label="Submitted reviews">
        <div className={styles.reviewList}>
          {reviews.map((review) => (
            <article key={review.reviewId} className={styles.savedReview}>
              <div className={styles.savedReviewRating}>
                <Rating
                  value={review.ratingUnits / 2}
                  precision={0.5}
                  readOnly
                  color="#f3c86b"
                  inactiveColor="#765c8e"
                  emptyStyle="outline"
                  size="sm"
                  animation="none"
                  aria-label={`${(review.ratingUnits / 2).toFixed(1)} out of 5`}
                />
                <strong>{(review.ratingUnits / 2).toFixed(1)} / 5.0</strong>
              </div>
              <ReviewCard review={review} showRating={false} />
            </article>
          ))}
        </div>
      </div>
      <footer className={styles.footer}>
        <DialogActions>
          <ShiningButton variant="outline" desktopAppearance onClick={close}>
            Close
          </ShiningButton>
        </DialogActions>
      </footer>
    </FadingDialog>
  )
}

export type { ReviewSection }
