import { ImageOff } from 'lucide-react'
import { useState } from 'react'

import { previewProductImportCsv } from '@/lib/product-import-csv'

import styles from './product-import-dialog.module.css'

type ImportPreviewRow = ReturnType<
  typeof previewProductImportCsv
>['rows'][number]

export function ImportRowCard({
  row,
  result,
  mode,
}: {
  row: ImportPreviewRow
  result?: string
  mode: 'preview' | 'results'
}) {
  const [imageFailed, setImageFailed] = useState(false)
  const published = mode === 'results' && result === 'Published'
  const skipped = mode === 'results' && result?.startsWith('Skipped:')
  const awaitingReview =
    mode === 'results' && result === 'Awaiting administrator review'
  const hasIssues = row.errors.length > 0
  const failed = mode === 'results' && !published && !skipped && !awaitingReview
  const imageUrl = row.imageUrls[0]
  // A visible URL preview is not proof that a remote image was imported.
  // On the results screen, show the photo only after publication succeeds.
  const showImage = Boolean(imageUrl && !imageFailed && !hasIssues && !failed)
  const stateLabel =
    mode === 'preview'
      ? hasIssues
        ? 'Needs attention'
        : imageFailed
        ? 'Check image'
        : 'Ready'
      : published
      ? 'Published'
      : skipped
      ? 'Skipped'
      : awaitingReview
      ? 'Awaiting review'
      : 'Failed'

  return (
    <article
      className={styles.productCard}
      data-invalid={hasIssues || failed || undefined}
    >
      <div className={styles.productMedia}>
        {showImage ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={imageUrl}
            alt={`Preview for ${row.title || `row ${row.line}`}`}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setImageFailed(true)}
          />
        ) : (
          <div
            className={styles.mediaPlaceholder}
            aria-label="No image preview"
          >
            <ImageOff size={24} aria-hidden="true" />
            <span>No preview</span>
          </div>
        )}
      </div>
      <div className={styles.productDetails}>
        <div className={styles.productTopline}>
          <span className={styles.rowNumber}>Row {row.line}</span>
          <span
            className={styles.rowStatus}
            data-state={
              hasIssues || failed
                ? 'error'
                : imageFailed || awaitingReview
                ? 'warning'
                : 'success'
            }
          >
            {stateLabel}
          </span>
        </div>
        <strong className={styles.productName}>
          {row.title || 'Untitled product'}
        </strong>
        <div className={styles.productPrice}>
          {Number.isFinite(row.priceCents) && row.priceCents >= 0
            ? `CA$${(row.priceCents / 100).toFixed(2)}`
            : 'Invalid price'}
        </div>
        <p className={styles.productMeta}>
          {[row.category, row.subcategory, row.condition]
            .filter(Boolean)
            .join(' · ') || 'Details unavailable'}
        </p>
        <p className={styles.productMeta}>
          {[row.fulfillment, row.paymentMethod, row.deliveryMethod].filter(Boolean).join(' · ') ||
            'Fulfillment unavailable'}
        </p>
        {row.fulfillment === 'DELIVERY' && (
          <p className={styles.productMeta}>
            Estimated delivery fee: {Number.isSafeInteger(row.estimatedDeliveryFeeCents) && row.estimatedDeliveryFeeCents >= 0
              ? `CA$${(row.estimatedDeliveryFeeCents / 100).toFixed(2)}`
              : 'Invalid delivery fee'}
          </p>
        )}
        {row.destination && <p className={styles.productMeta}>Destination: {row.destination.city ? `${row.destination.city}, ${row.destination.provinceCode} · ${row.destination.postalCode}` : 'Google Place ID supplied'} · {published ? 'Imported' : 'Checked against Google during import'}</p>}
        <p className={styles.imageCount}>
          {row.imageUrls.length}{' '}
          {row.imageUrls.length === 1 ? 'image' : 'images'}
          {mode === 'preview' && imageUrl && !imageFailed && !hasIssues
            ? ' · URL preview only'
            : ''}
        </p>
        {row.quantity !== undefined && (
          <p className={styles.productMeta}>
            Initial inventory: {row.quantity}
          </p>
        )}
        {row.potentialDuplicateReason && (
          <p className={styles.productMeta}>
            Potential duplicate: {row.potentialDuplicateReason}
          </p>
        )}
        {mode === 'preview' && imageFailed && !hasIssues && (
          <p className={styles.imageWarning} role="status">
            Image preview unavailable. The URL may still work during import.
          </p>
        )}
        {mode === 'preview' && result && !hasIssues && (
          <p className={styles.rowProgress} role="status">
            {result}
          </p>
        )}
        {mode === 'results' && awaitingReview && (
          <p className={styles.rowProgress} role="status">
            This row is held for administrator review and has not been published.
          </p>
        )}
        {mode === 'results' && (failed || skipped) && (
          <p className={styles.rowError} role="alert">
            {result || 'Not processed'}
          </p>
        )}
        {row.errors.map((error) => (
          <p key={error} className={styles.rowError} role="alert">
            {error}
          </p>
        ))}
      </div>
    </article>
  )
}
