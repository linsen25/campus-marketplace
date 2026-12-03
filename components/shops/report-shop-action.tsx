import { Flag } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import ShiningButton from '@/components/animata/button/shining-button'
import { useAuthModal } from '@/components/auth/auth-modal'
import { useMarketplaceSession } from '@/components/listings/marketplace-session'
import { FadingDialog } from '@/components/ui/fading-dialog'
import { DialogCloseButton } from '@/components/ui/dialog-close-button'
import { marketplaceRequest } from '@/lib/listings-api'
import { reportPhotoId, reportTextLimit, reportTitles, reportUuid, reportReasons, validReportText } from '@/lib/shop-report'
import type { ReportKind, ReportReceipt } from '@/lib/shop-report'
import styles from './shop-report.module.css'

type Props = { kind: ReportKind; targetId: string; name: string; meta?: string; image?: string; content?: string | null; fields?: Record<string, string | null | undefined>; photos?: string[]; disabled?: boolean; compactClassName?: string; iconOnly?: boolean; triggerLabel?: string; disabledReason?: string }
/** The same report trigger for live products and local-only examples. */
export function ReportIconTrigger({ title, triggerLabel, disabled = false, disabledReason, onClick }: { title: string; triggerLabel?: string; disabled?: boolean; disabledReason?: string; onClick: () => void }) {
  return <button type="button" className={styles.iconTrigger} data-report-trigger={triggerLabel ? "labeled" : undefined} aria-label={triggerLabel || title} title={disabled && disabledReason ? disabledReason : triggerLabel || title} disabled={disabled} onClick={onClick}><Flag size={22} aria-hidden="true"/>{triggerLabel && <span>{triggerLabel}</span>}</button>
}

// Remount on target change: no draft, receipt or pending auth can cross objects.
export function ReportAction(props: Props) { return <ReportForm key={`${props.kind}:${props.targetId}`} {...props} /> }
function ReportForm({ kind, targetId, name, meta, image, content, fields, photos = [], disabled = false, compactClassName, iconOnly = false, triggerLabel, disabledReason }: Props) {
  const { seller, error: sessionError, loading } = useMarketplaceSession()
  const { openAuth } = useAuthModal()
  const pending = useRef(false)
  const running = useRef(false)
  const actionId = useRef('')
  const [actor, setActor] = useState('')
  const [reason, setReason] = useState('')
  const [photoId, setPhotoId] = useState('')
  const [details, setDetails] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [receipt, setReceipt] = useState<ReportReceipt | null>(null)
  const unavailable = disabled || loading || Boolean(sessionError) || !reportUuid(targetId)
  const availablePhotos = photos.flatMap(url => { const id = reportPhotoId(kind, targetId, url); return id ? [{ id, url }] : [] })
  const valid = Boolean(reason && validReportText(details) && (reason !== 'other' || details.trim()) && (reason !== 'photo' || availablePhotos.some(p => p.id === photoId)))
  const reset = () => { actionId.current = ''; setReason(''); setPhotoId(''); setDetails(''); setError(''); setReceipt(null) }
  const changed = () => { actionId.current = ''; setError('') }
  const open = () => {
    if (unavailable || running.current) return
    if (!seller) {
      pending.current = true
      openAuth({ mode: 'signin', intent: 'report-shop', onDismiss: () => { pending.current = false } })
      return
    }
    reset(); setActor(seller.id)
  }
  useEffect(() => () => { pending.current = false }, [])
  useEffect(() => {
    if (seller && pending.current && !loading) {
      pending.current = false
      if (!unavailable) { reset(); setActor(seller.id) }
    }
  }, [seller?.id, unavailable, loading])
  useEffect(() => { if (actor && seller?.id !== actor) { setActor(''); reset() } }, [actor, seller?.id])
  const close = () => { if (!running.current) { setActor(''); reset() } }
  const visible = Boolean(actor && actor === seller?.id && !unavailable)
  const submit = async () => {
    if (!visible || !valid || running.current || receipt) return
    running.current = true; setBusy(true); setError('')
    try {
      if (!actionId.current) actionId.current = crypto.randomUUID()
      const result = await marketplaceRequest<ReportReceipt>('/api/shop/report', 'POST', {
        targetKind: kind, targetId, actionId: actionId.current, reason, details: details.trim(), photoId: reason === 'photo' ? photoId : null,
      })
      if (!reportUuid(result?.reportId) || !['received', 'already_pending'].includes(result?.outcome)) throw new Error('Unable to confirm submission. Please retry.')
      setReceipt(result)
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to submit report. Please retry.') }
    finally { running.current = false; setBusy(false) }
  }
  const title = reportTitles[kind]
  const selectedContent = reason && fields && Object.prototype.hasOwnProperty.call(fields, reason) ? fields[reason] : content
  return <>
    {iconOnly ? <ReportIconTrigger title={title} triggerLabel={triggerLabel} disabled={unavailable} disabledReason={disabled ? disabledReason : undefined} onClick={open} /> : compactClassName ? <button type="button" className={compactClassName} disabled={unavailable} onClick={open}><Flag size={14} aria-hidden="true"/> {title}</button> : <ShiningButton variant="red" showArrow={false} disabled={unavailable} onClick={open}><Flag size={19} aria-hidden="true"/> {title}</ShiningButton>}
    {visible && <FadingDialog className={styles.dialog} aria-label={title} onRequestClose={close} dismissOnBackdrop={!busy} focusAtTop>
      <header className={styles.header}><h2>{title}</h2><DialogCloseButton aria-label="Close report" disabled={busy} onClick={close}/></header>
      <div className={styles.target} data-kind={kind}>
        <div className={styles.targetImage}>{image ? <img src={image} alt="" /> : <span>{name.slice(0,2).toUpperCase()}</span>}</div>
        <div><strong>{name}</strong>{meta && <p>{meta}</p>}</div>
      </div>
      {receipt ? <div className={styles.body} role="status"><h3>{receipt.outcome === 'already_pending' ? 'Report already pending' : 'Report received'}</h3><p>{receipt.outcome === 'already_pending' ? 'You already have a report awaiting review for this item.' : 'Thank you. Your report has been submitted for review.'} Your report is not publicly visible.</p><ShiningButton variant="purple" showArrow={false} onClick={close}>Done</ShiningButton></div> : <form className={styles.body} onSubmit={event => { event.preventDefault(); void submit() }}>
        {selectedContent && <div className={styles.targetContent}>{selectedContent}</div>}
        <fieldset className={styles.reasons} disabled={busy}><legend>What is the issue? (required)</legend>
          {reportReasons[kind].filter(([value]) => value !== 'photo' || availablePhotos.length > 0).map(([value,label]) => <label key={value}><input type="radio" name="report-reason" checked={reason === value} onChange={() => { changed(); setReason(value); setPhotoId('') }}/>{label}</label>)}
        </fieldset>
        {reason === 'photo' && <fieldset className={styles.reasons} disabled={busy}><legend>Select the problematic photo (required)</legend><div className={styles.photoGrid}>{availablePhotos.map((photo,index) => <label key={photo.id} className={styles.photoOption}><input type="radio" name="report-photo" checked={photoId === photo.id} onChange={() => { changed(); setPhotoId(photo.id) }}/><img src={photo.url} alt={`Photo ${index + 1}`}/></label>)}</div></fieldset>}
        <label className={styles.field}>{reason === 'other' ? 'Describe the issue (required)' : 'Additional details (optional)'}<textarea rows={3} maxLength={reportTextLimit} value={details} disabled={busy} onChange={event => { changed(); setDetails(event.target.value) }}/></label>
        <p className={styles.muted}>{details.length}/{reportTextLimit} · Only authorized reviewers can see this report. Do not include payment credentials or personal contact details.</p>
        {error && <p className={styles.error} role="alert">{error}</p>}
        <ShiningButton type="submit" variant="red" widthMode="full" showArrow={false} disabled={!valid || busy} loading={busy}>Submit Report</ShiningButton>
      </form>}
    </FadingDialog>}
  </>
}
