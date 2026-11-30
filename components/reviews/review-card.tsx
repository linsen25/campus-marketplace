import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Flag, Reply, Star, StarHalf, X } from 'lucide-react'
import ShiningButton from '@/components/animata/button/shining-button'
import { FadingDialog } from '@/components/ui/fading-dialog'
import { Rating02Expression } from '@/components/ui/rating-02'
import { submitReviewReply } from '@/lib/reviews-api'
import type { ReviewReply, SavedReview } from '@/types/review'
import styles from './review-card.module.css'

export function ReviewCard({ review, showRating = true, ownerMode = false, onReply, onReport }: {
  review: SavedReview
  showRating?: boolean
  ownerMode?: boolean
  onReply?: (reply: ReviewReply) => void
  onReport?: () => void
}) {
  const [reply, setReply] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [savedReply, setSavedReply] = useState(review.reply)
  const [active, setActive] = useState<number | null>(null)
  const touch = useRef<number | null>(null)
  const photos = (review.photoUrls ?? []).slice(0, 6)
  const name = review.reviewerName || 'Buyer'
  const rating = review.ratingUnits / 2
  useEffect(() => setSavedReply(review.reply), [review.reply])
  const move = (delta: number) => setActive((index) => index === null || !photos.length ? null : (index + delta + photos.length) % photos.length)
  const save = async () => {
    if (!reply.trim() || busy) return
    setBusy(true); setError('')
    try {
      const result = await submitReviewReply(review.reviewId, reply.trim())
      setSavedReply(result); setReply(''); onReply?.(result)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to submit reply.')
    } finally { setBusy(false) }
  }
  return (
    <article aria-label="Review" className={styles.card} data-light={!showRating || undefined}>
      <div className={styles.columns}>
        <div className={styles.identity}>
          <div className={styles.person}>
            <span className={styles.avatar}>{review.reviewerAvatarUrl ? <img src={review.reviewerAvatarUrl} alt="" /> : name.slice(0, 2).toUpperCase()}</span>
            <div><strong>{name}</strong><time dateTime={review.reviewedAt}>{new Date(review.reviewedAt).toLocaleString('en-CA')}</time></div>
          </div>
          {ownerMode && (review.productTitle || review.orderId) && <div className={styles.person}>
            {review.productImageUrl && <img className={styles.product} src={review.productImageUrl} alt="" />}
            <div>{review.productTitle && <strong>{review.productTitle}</strong>}{review.orderId && <small>Order #{review.orderId}</small>}</div>
          </div>}
        </div>
        <div className={styles.content}>
          <div className={styles.ratingRow}>
            {showRating && <div className={styles.rating} aria-label={`${rating} out of 5`}>
              <span className={styles.stars} aria-hidden="true">{Array.from({length:5}, (_, index) => {
                const amount = rating - index
                return <span className={styles.star} key={index}><Star size={19} fill={amount >= 1 ? 'currentColor' : 'none'} />{amount === .5 && <StarHalf className={styles.half} size={19} fill="currentColor" />}</span>
              })}</span>
              <strong>{rating.toFixed(1)} / 5</strong><Rating02Expression value={rating} />
            </div>}
            {showRating && <button type="button" className={styles.report} disabled={!onReport} title={!onReport ? 'Reporting is not connected yet' : undefined} onClick={onReport}><Flag size={14}/> Report review</button>}
          </div>
          {review.quickTags.length > 0 && <div className={styles.tags}>{review.quickTags.map((tag, index) => <span key={`${tag}-${index}`}>{tag}</span>)}</div>}
          {review.comment && <p className={styles.comment}>{review.comment}</p>}
          {photos.length > 0 && <div className={styles.photos}>{photos.map((url, index) => <button key={index} type="button" aria-label={`Open review photo ${index + 1}`} onClick={() => setActive(index)}><img src={url} alt={`Review photo ${index + 1}`} loading="lazy" /></button>)}</div>}
        </div>
      </div>
      {savedReply && <div className={styles.reply}><Reply size={18}/><div><strong>{ownerMode ? 'Your reply' : 'Seller reply'}</strong><time dateTime={savedReply.repliedAt}>{new Date(savedReply.repliedAt).toLocaleString('en-CA')}</time><p>{savedReply.reply}</p></div></div>}
      {(ownerMode || review.canReply) && !savedReply && <div className={styles.reply}><Reply size={18}/><div className={styles.replyForm}><strong>Reply to this review</strong><textarea value={reply} maxLength={200} onChange={(event) => setReply(event.target.value)} aria-label="Seller reply" placeholder="Write a reply..."/><small>{reply.length} / 200</small>{error && <p role="alert">{error}</p>}</div><ShiningButton variant="purple" size="compact" widthMode="intrinsic" showArrow={false} loading={busy} disabled={busy || !reply.trim()} onClick={() => void save()}>Reply</ShiningButton></div>}
      {active !== null && photos[active] && <FadingDialog className={styles.viewer} aria-label="Review photos" onRequestClose={() => setActive(null)} focusAtTop>
        <div className={styles.viewerHeader}><strong>Review Photos</strong><button type="button" aria-label="Close preview" onClick={() => setActive(null)}><X /></button></div>
        <div className={styles.large} onTouchStart={(event) => { touch.current = event.touches[0].clientX }} onTouchEnd={(event) => { if (touch.current !== null) { const delta = event.changedTouches[0].clientX - touch.current; if (Math.abs(delta) > 45) move(delta < 0 ? 1 : -1) } touch.current = null }}>
          <button type="button" aria-label="Previous photo" disabled={photos.length < 2} onClick={() => move(-1)}><ChevronLeft /></button><img src={photos[active]} alt={`Review photo ${active + 1}`} /><button type="button" aria-label="Next photo" disabled={photos.length < 2} onClick={() => move(1)}><ChevronRight /></button>
        </div><p className={styles.counter}>{active + 1} / {photos.length}</p><div className={styles.thumbs}>{photos.map((url, index) => <button key={index} type="button" aria-label={`Show photo ${index + 1}`} aria-current={index === active} onClick={() => setActive(index)}><img src={url} alt=""/></button>)}</div>
      </FadingDialog>}
    </article>
  )
}
