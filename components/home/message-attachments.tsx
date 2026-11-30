import { ArrowLeft, ArrowRight, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { AccessibleAction } from '@/components/accessible-action'
import uploaderStyles from '@/components/listings/listing-uploader.module.css'
import { FileDrop } from '@/components/velora/file-drop'
import { FadingDialog } from '@/components/ui/fading-dialog'
import ShiningButton from '@/components/animata/button/shining-button'
import { messageImageLimit, validateMessageImages } from '@/lib/message-images'
import {
  cancelImageSubmission,
  finalizeImageSubmission,
  prepareImageSubmission,
  uploadImageSlot,
} from '@/lib/messages-api'
import type { ImageSubmission } from '@/lib/messages-api'
import type { ImageAttachment, Message } from '@/types/message'

import styles from './message-attachments.module.css'

type PendingPhoto = { file: File; image: ImageAttachment }

/** Owns local files/URLs until a canonical durable send succeeds. */
export function MessageAttachments({
  onCancel,
  onSend,
  onComplete,
  sendEnabled = true,
  conversationId,
}: {
  onCancel: () => void
  onSend: (message: Message) => Promise<void>
  onComplete: () => void
  /** Legacy caller hook; ShiningButton now owns the visible action styling. */
  sendClassName?: string
  sendEnabled?: boolean
  conversationId: string
}) {
  const [photos, setPhotos] = useState<PendingPhoto[]>([])
  const pending = useRef<PendingPhoto[]>([])
  const [index, setIndex] = useState(0)
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const [reserved, setReserved] = useState(false)
  const submission = useRef<ImageSubmission | null>(null)
  const nonce = useRef<string | null>(null)
  const controller = useRef<AbortController | null>(null)
  const finalizedAttempt = useRef(false)
  const mounted = useRef(true)
  const completed = useRef(false)
  const cancelling = useRef(false)
  const inFlight = useRef<Promise<unknown> | null>(null)
  useEffect(
    () => () => {
      mounted.current = false
      controller.current?.abort()
      const id = submission.current?.id
      if (id && !finalizedAttempt.current) {
        ;(inFlight.current || Promise.resolve())
          .catch(() => undefined)
          .then(() => cancelImageSubmission(id))
          .catch(() => undefined)
      }
      pending.current.forEach(({ image }) =>
        URL.revokeObjectURL(image.previewUrl)
      )
      pending.current = []
    },
    []
  )
  const cards = useMemo(
    () =>
      photos.length
        ? photos.map(({ image }) => ({
            id: image.id,
            image: image.previewUrl,
          }))
        : [
            {
              id: 'empty',
              color: '#2a2134',
              content: (
                <span className={uploaderStyles.choose}>
                  No photos selected
                </span>
              ),
            },
          ],
    [photos]
  )
  const select = (files: File[]) => {
    if (sending || reserved) return
    try {
      validateMessageImages(files, pending.current.length)
      const additions = files.map((file) => ({
        file,
        image: {
          id: crypto.randomUUID(),
          name: file.name,
          size: file.size,
          mimeType: file.type,
          previewUrl: URL.createObjectURL(file),
        },
      }))
      pending.current = [...pending.current, ...additions]
      setPhotos(pending.current)
      setError('')
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : 'Unable to add photos.'
      )
    }
  }
  const removePhoto = (slot: number) => {
    const removed = pending.current[slot]
    if (!removed || sending || reserved) return
    URL.revokeObjectURL(removed.image.previewUrl)
    pending.current = pending.current.filter((_, position) => position !== slot)
    setPhotos(pending.current)
    setIndex((current) =>
      Math.max(
        0,
        Math.min(current > slot ? current - 1 : current, pending.current.length - 1)
      )
    )
    setError('')
  }
  const send = () => {
    if (!sendEnabled || !pending.current.length || sending) return undefined
    setSending(true)
    setReserved(true)
    setError('')
    nonce.current ||= crypto.randomUUID()
    const task = async () => {
      try {
        const files = pending.current.map((item) => item.file)
        submission.current = await prepareImageSubmission(
          conversationId,
          files,
          nonce.current as string
        )
        const reservation = submission.current
        if (!mounted.current || cancelling.current) {
          if (reservation.state === 'pending')
            await cancelImageSubmission(reservation.id)
          return
        }
        if (reservation.state === 'abandoned')
          throw new Error(
            'This upload was cancelled. Close it and select photos again.'
          )
        controller.current = new AbortController()
        if (reservation.state === 'pending') {
          for (let slotIndex = 0; slotIndex < files.length; slotIndex += 1) {
            await uploadImageSlot(
              reservation.id,
              reservation.manifest[slotIndex].id,
              files[slotIndex],
              controller.current.signal
            )
          }
        }
        if (!mounted.current || cancelling.current) return
        finalizedAttempt.current = true
        const message = await finalizeImageSubmission(reservation.id)
        completed.current = true
        await onSend(message)
        pending.current.forEach(({ image }) =>
          URL.revokeObjectURL(image.previewUrl)
        )
        pending.current = []
      } catch (reason) {
        if (mounted.current) {
          setError(
            reason instanceof Error
              ? reason.message
              : 'Unable to send photos. Retry the same selection.'
          )
          setSending(false)
        }
        throw reason
      }
    }
    inFlight.current = task().then(() => {
      if (completed.current) onComplete()
    })
    return inFlight.current
  }
  const cancel = async () => {
    if (cancelling.current) return
    cancelling.current = true
    const id = submission.current?.id
    try {
      if (id) await cancelImageSubmission(id)
      controller.current?.abort()
      await inFlight.current?.catch(() => undefined)
      if (submission.current?.id)
        await cancelImageSubmission(submission.current.id)
      onCancel()
    } catch {
      cancelling.current = false
      if (mounted.current)
        setError(
          'Send may already have completed. Retry Send to confirm it before closing.'
        )
    }
  }
  return (
    <FadingDialog
      className={styles.modal}
      aria-label="Attach photos"
      onRequestClose={() => {
        void cancel()
      }}
      dismissOnBackdrop={false}
      focusAtTop={true}
    >
      <section className={styles.composer} aria-label="Attach photos">
        <header className={styles.modalHeader}>
          <h2>Attach photos</h2>
          <button
            type="button"
            className={styles.close}
            aria-label="Close attachment dialog"
            onClick={() => {
              void cancel()
            }}
          >
            <X size={24} aria-hidden={true} />
          </button>
        </header>
        <div className={styles.actions}>
          <ShiningButton
            variant="red"
            showArrow={false}
            disabled={sending || reserved}
            onClick={() => {
              void cancel()
            }}
          >
            Discard
          </ShiningButton>
          <ShiningButton
            variant="purple"
            showArrow={false}
            loading={sending}
            disabled={!sendEnabled || !photos.length || sending}
            onClick={() => {
              void send()?.catch(() => undefined)
            }}
          >
            Confirm
          </ShiningButton>
        </div>
        <div className={styles.content}>
          {!sendEnabled && (
            <p role="status" className={styles.hint}>
              Image sending is not available yet. Selected photos are temporary
              and will not be uploaded.
            </p>
          )}
          <div className={styles.preview} data-selected-photos="true">
            <div className={styles.photoCard} aria-label="Attachment photo album">
              <div className={`${uploaderStyles.action} ${styles.photoArea}`}>
                <AccessibleAction
                  items={cards}
                  activeIndex={index}
                  randomRotation={photos.length === 0}
                  maxVisible={messageImageLimit}
                  cardWidth={300}
                  cardHeight={300}
                  disabled={sending || reserved}
                />
              </div>
              {photos.length > 0 && (
                <>
                  <button
                    type="button"
                    className={`${styles.photoNav} ${styles.photoNavPrev}`}
                    aria-label="Previous selected photo"
                    disabled={sending || reserved || index === 0}
                    onClick={() => setIndex((current) => Math.max(0, current - 1))}
                  >
                    <ArrowLeft size={18} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className={`${styles.photoNav} ${styles.photoNavNext}`}
                    aria-label="Next selected photo"
                    disabled={sending || reserved || index >= photos.length - 1}
                    onClick={() =>
                      setIndex((current) => Math.min(photos.length - 1, current + 1))
                    }
                  >
                    <ArrowRight size={18} aria-hidden="true" />
                  </button>
                  <span className={styles.photoCounter}>
                    {index + 1} / {photos.length}
                  </span>
                </>
              )}
            </div>

            <div className={styles.thumbnails} aria-label="Photo thumbnails">
              {Array.from({ length: messageImageLimit }, (_, slot) => {
                const photo = photos[slot]

                return (
                  <div key={slot} className={styles.thumbnailSlot}>
                    <button
                      type="button"
                      className={styles.thumbnail}
                      data-selected={photo && index === slot ? true : undefined}
                      aria-label={
                        photo
                          ? `Preview photo ${slot + 1}`
                          : `Empty photo slot ${slot + 1}`
                      }
                      aria-pressed={photo ? index === slot : undefined}
                      disabled={!photo || sending || reserved}
                      onClick={() => setIndex(slot)}
                    >
                      {photo ? (
                        // eslint-disable-next-line @next/next/no-img-element -- Local temporary object URL preview.
                        <img src={photo.image.previewUrl} alt="" />
                      ) : (
                        <span aria-hidden="true">+</span>
                      )}
                    </button>
                    {photo && (
                      <button
                        type="button"
                        className={styles.thumbnailRemove}
                        aria-label={`Remove photo ${slot + 1}`}
                        disabled={sending || reserved}
                        onClick={() => removePhoto(slot)}
                      >
                        <X size={12} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                )
              })}
            </div>

          </div>

          <div className={styles.upload}>
            <FileDrop
              inputId="message-photos"
              inputLabel="Attachment photos"
              accept="image/jpeg,image/png,image/webp"
              files={photos.map(({ file }) => file)}
              showFiles={false}
              disabled={sending || reserved}
              onFiles={select}
            />
            <p className={styles.hint}>
              1-4 photos. JPEG, PNG or WebP. Maximum 3 MB each.
            </p>
            {error && <p role="alert">{error}</p>}
          </div>
        </div>
      </section>
    </FadingDialog>
  )
}
