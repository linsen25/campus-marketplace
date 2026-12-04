import { FileDown, FileUp, RefreshCw } from 'lucide-react'
import { AnimatePresence, m, useReducedMotion } from 'framer-motion'
import { useRef, useState } from 'react'

import ShiningButton from '@/components/animata/button/shining-button'
import { OrderProgress } from '@/components/home/order-progress'
import { DialogActions } from '@/components/ui/dialog-actions'
import { DialogCloseButton } from '@/components/ui/dialog-close-button'
import { FadingDialog } from '@/components/ui/fading-dialog'
import {
  downloadProductImportTemplate,
  previewProductImportCsv,
  productImportLimits,
} from '@/lib/product-import-csv'
import type { ListingChannel } from '@/types/listing'

import { ImportRowCard } from './product-import-row-card'
import styles from './product-import-dialog.module.css'

type Stage = 'upload' | 'preview' | 'results'

export function ProductImportDialog({
  channel,
  onClose,
  onTemplateDownloaded,
  onImported,
}: {
  channel: ListingChannel
  onClose: () => void
  onTemplateDownloaded: () => void
  onImported: () => void
}) {
  const [stage, setStage] = useState<Stage>('upload')
  const reducedMotion = useReducedMotion()
  const [preview, setPreview] = useState<ReturnType<
    typeof previewProductImportCsv
  > | null>(null)
  const [fileName, setFileName] = useState('')
  const [fileError, setFileError] = useState('')
  const [results, setResults] = useState<Record<number, string>>({})
  const [batchId, setBatchId] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const [progressMessage, setProgressMessage] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  const returnToUpload = () => {
    setStage('upload')
    setPreview(null)
    setFileName('')
    setFileError('')
    setResults({})
    setBatchId(null)
    setProgressMessage('')
    if (inputRef.current) inputRef.current.value = ''
  }

  const downloadTemplate = () => {
    downloadProductImportTemplate(channel)
    onTemplateDownloaded()
  }
  const upload = async (file?: File) => {
    if (!file) return
    setFileError('')
    if (!file.name.toLocaleLowerCase().endsWith('.csv')) {
      setFileError('Choose a .csv file.')
      return
    }
    if (file.size === 0) {
      setFileError(
        'CSV is empty. Choose a file containing headers and products.'
      )
      return
    }
    if (file.size > productImportLimits.bytes) {
      setFileError(
        `CSV must be ${productImportLimits.bytes / 1024 / 1024} MB or smaller.`
      )
      return
    }
    try {
      const result = previewProductImportCsv(await file.text(), channel)
      // A new CSV must never reuse the previous import batch or row results.
      setBatchId(null)
      setResults({})
      setProgressMessage('')
      setFileName(file.name)
      setPreview(result)
      setStage('preview')
      if (channel === 'shop' && result.validCount) {
        void fetch('/api/listing-imports/duplicates', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'X-Marketplace-Request': '1',
          },
          body: JSON.stringify({
            rows: result.rows
              .filter((row) => !row.errors.length)
              .map((row) => ({
                line: row.line,
                title: row.title,
                description: row.description,
                priceCents: row.priceCents,
                category: row.category,
                subcategory: row.subcategory,
                condition: row.condition,
                fulfillment: row.fulfillment,
                paymentMethod: row.paymentMethod,
                deliveryMethod: row.deliveryMethod,
                destination: row.destination,
                pickupArea: row.pickupArea,
                estimatedDeliveryFeeCents: row.estimatedDeliveryFeeCents,
                imageUrls: row.imageUrls,
                quantity: row.quantity,
              })),
          }),
        })
          .then(async (response) => {
            if (!response.ok) return
            const duplicates = await response.json()
            if (!duplicates || typeof duplicates !== 'object') return
            setPreview((current) =>
              current
                ? {
                    ...current,
                    rows: current.rows.map((row) => ({
                      ...row,
                      ...(typeof duplicates[row.line] === 'string'
                        ? { potentialDuplicateReason: duplicates[row.line] }
                        : {}),
                    })),
                  }
                : current
            )
          })
          .catch(() => undefined)
      }
    } catch {
      setFileError('Unable to read CSV. Save it as UTF-8 CSV and try again.')
    }
  }
  const importableRows = preview?.rows.filter((row) => !row.errors.length) ?? []
  // A corrected CSV must be selected before anything is created. This avoids
  // presenting a partial-import action as recovery for validation failures.
  const hasValidationErrors = Boolean(
    preview?.fileErrors.length || preview?.invalidCount
  )
  const canImport = Boolean(importableRows.length && !hasValidationErrors)
  const failedRowCount = importableRows.filter(
    (row) => results[row.line] !== 'Published'
  ).length
  const importProducts = async () => {
    if (!preview || !canImport || importing) return
    setImporting(true)
    setFileError('')
    setProgressMessage('Creating import batch...')
    const next: Record<number, string> = { ...results }
    for (const row of preview.rows) {
      if (row.errors.length) next[row.line] = 'Skipped: validation failed.'
    }
    try {
      let activeBatchId = batchId
      if (!activeBatchId) {
        const created = await fetch('/api/listing-imports', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'X-Marketplace-Request': '1',
          },
          body: JSON.stringify({
            channel,
            actionId: crypto.randomUUID(),
            // `errors` is preview-only UI state and deliberately never enters
            // the server-side batch contract.
            rows: importableRows.map((row) => ({
              line: row.line,
              title: row.title,
              description: row.description,
              priceCents: row.priceCents,
              category: row.category,
              subcategory: row.subcategory,
              condition: row.condition,
              fulfillment: row.fulfillment,
              paymentMethod: row.paymentMethod,
              deliveryMethod: row.deliveryMethod,
              destination: row.destination,
              pickupArea: row.pickupArea,
              estimatedDeliveryFeeCents: row.estimatedDeliveryFeeCents,
              imageUrls: row.imageUrls,
              ...(channel === 'shop' ? { quantity: row.quantity } : {}),
            })),
          }),
        })
        const batch = await created.json()
        if (!created.ok || typeof batch?.batchId !== 'string')
          throw new Error(batch?.error || 'Unable to create import batch.')
        activeBatchId = batch.batchId
        setBatchId(activeBatchId)
      }
      if (!activeBatchId) throw new Error('Unable to create import batch.')
      for (const row of importableRows) {
        if (next[row.line] === 'Published') continue
        try {
          const completed = Object.values(next).filter(
            (value) => value === 'Published'
          ).length
          setProgressMessage(
            `Importing product ${completed + 1} of ${importableRows.length}...`
          )
          next[row.line] = 'Creating product and downloading images…'
          setResults({ ...next })
          const draftResponse = await fetch(
            `/api/listing-imports/${encodeURIComponent(activeBatchId)}/rows/${
              row.line
            }`,
            {
              method: 'POST',
              credentials: 'same-origin',
              headers: {
                'Content-Type': 'application/json',
                'X-Marketplace-Request': '1',
              },
              body: '{}',
            }
          )
          const draft = await draftResponse.json()
          if (!draftResponse.ok || typeof draft?.listingId !== 'string')
            throw new Error(draft?.error || 'Unable to create listing draft.')
          if (draft.state === 'pending_review') {
            next[row.line] = 'Awaiting administrator review'
            continue
          }
          if (draft.state !== 'created')
            throw new Error(draft?.error || 'Unable to publish import listing.')
          next[row.line] = 'Published'
        } catch (error) {
          next[row.line] =
            error instanceof Error ? error.message : 'Import failed.'
        }
        setResults({ ...next })
      }
      const publishedCount = importableRows.filter(
        (row) => next[row.line] === 'Published'
      ).length
      const pendingReviewCount = importableRows.filter(
        (row) => next[row.line] === 'Awaiting administrator review'
      ).length
      const failedCount = importableRows.length - publishedCount
      setProgressMessage(
        failedCount === 0
          ? `All ${publishedCount} products published.`
          : `${publishedCount} published · ${pendingReviewCount} awaiting review · ${failedCount - pendingReviewCount} failed.`
      )
      setStage('results')
      if (Object.values(next).some((value) => value === 'Published'))
        onImported()
    } catch (error) {
      setFileError(error instanceof Error ? error.message : 'Import failed.')
      setProgressMessage('')
    } finally {
      setImporting(false)
    }
  }

  return (
    <FadingDialog
      className={styles.dialog}
      aria-label="Import product data"
      data-product-import-channel={channel}
      dismissOnBackdrop={false}
      focusAtTop={true}
      tabIndex={-1}
      onRequestClose={onClose}
    >
      <header className={styles.header}>
        <span className={styles.titleIcon} aria-hidden="true">
          <FileUp size={20} />
        </span>
        <span>
          <h2>Import product data</h2>
          <p>
            {channel === 'shop' ? 'Shop products' : 'Resale listings'} · CSV
            validation preview
          </p>
          <p>Destination is optional; supplied addresses must be verified.</p>
        </span>
        <DialogCloseButton aria-label="Close import dialog" onClick={onClose} />
      </header>
      <div className={styles.body}>
        <div className={styles.timeline}>
          <OrderProgress
            embedded
            ariaLabel="CSV validation progress"
            current={{ upload: 0, preview: 1, results: 2 }[stage]}
            completed={{ upload: 0, preview: 1, results: 3 }[stage]}
            steps={['Upload CSV', 'Validate & preview', 'Import results']}
          />
        </div>
        <AnimatePresence initial={false}>
          {stage === 'upload' ? (
            <m.section
              key="csv-upload"
              className={styles.upload}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{
                duration: reducedMotion ? 0 : 0.18,
                ease: 'easeInOut',
              }}
            >
              <div className={styles.uploadCopy}>
                <h3>Upload CSV</h3>
                <p>Import multiple Delivery products at once using a CSV file. Use UU Pay and choose a delivery method for every row.</p>
                <p>Buyer addresses and delivery dates are agreed later in Offers. Meeting imports currently require a verified Google Place and are not supported by CSV.</p>
                <span className={styles.uploadLimit}>
                  Maximum {productImportLimits.rows} rows · 1 MB · UTF-8
                </span>
              </div>

              <div className={styles.uploadControls}>
                <input
                  ref={inputRef}
                  className={styles.fileInput}
                  type="file"
                  accept=".csv,text/csv"
                  aria-label="Choose CSV file"
                  onChange={(event) => upload(event.target.files?.[0])}
                />

                <button
                  type="button"
                  className={styles.dropZone}
                  onClick={() => inputRef.current?.click()}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => {
                    event.preventDefault()
                    void upload(event.dataTransfer.files[0])
                  }}
                >
                  <FileUp size={32} aria-hidden="true" />
                  <strong>Upload CSV file</strong>
                  <span>Choose a file or drag it here</span>
                  <span className={styles.browseLabel}>Browse files</span>
                </button>

                {fileError && (
                  <p className={styles.error} role="alert">
                    {fileError}
                  </p>
                )}

                <button
                  type="button"
                  className={styles.templateLink}
                  onClick={downloadTemplate}
                >
                  <FileDown size={16} aria-hidden="true" />
                  Download data template
                </button>
              </div>
            </m.section>
          ) : stage === 'preview' && preview ? (
            <m.section
              key="csv-preview"
              className={styles.preview}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{
                duration: reducedMotion ? 0 : 0.18,
                ease: 'easeInOut',
              }}
            >
              <h3>{fileName}</h3>
              <p>
                {preview.validCount} valid · {preview.invalidCount} with errors
              </p>
              {(fileError || progressMessage) && (
                <p
                  className={fileError ? styles.error : styles.progress}
                  role={fileError ? 'alert' : 'status'}
                  aria-live="polite"
                >
                  {fileError || progressMessage}
                </p>
              )}
              {(preview.fileErrors.length > 0 || preview.invalidCount > 0) && (
                <p className={styles.error} role="alert">
                  CSV validation failed. Fix the issues below and select Retry
                  to upload a corrected file.
                </p>
              )}
              {preview.fileErrors.map((error) => (
                <p key={error} className={styles.error} role="alert">
                  {error}
                </p>
              ))}
              <div className={styles.rows}>
                {preview.rows.map((row) => (
                  <ImportRowCard
                    key={`${fileName}-${row.line}-${row.imageUrls[0] || ''}`}
                    row={row}
                    result={importing ? results[row.line] : undefined}
                    mode="preview"
                  />
                ))}
              </div>
            </m.section>
          ) : stage === 'results' && preview ? (
            <m.section
              key="csv-results"
              className={styles.preview}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reducedMotion ? 0 : 0.18 }}
            >
              <h3>Import results</h3>
              {progressMessage && <p role="status">{progressMessage}</p>}
              <div className={styles.rows}>
                {preview.rows.map((row) => (
                  <ImportRowCard
                    key={`${fileName}-${row.line}-${row.imageUrls[0] || ''}`}
                    row={row}
                    result={results[row.line]}
                    mode="results"
                  />
                ))}
              </div>
            </m.section>
          ) : null}
        </AnimatePresence>
      </div>
      <footer className={styles.footer}>
        <DialogActions>
          <span>
            <ShiningButton
              size="compact"
              variant={channel === 'shop' ? 'green' : 'purple'}
              showArrow={false}
              disabled={importing}
              onClick={() => {
                if (stage === 'results') {
                  setStage('preview')
                  setProgressMessage('')
                } else if (stage === 'preview') {
                  returnToUpload()
                } else {
                  onClose()
                }
              }}
            >
              Back
            </ShiningButton>
          </span>
          <span>
            {stage === 'upload' && (
              <ShiningButton
                size="compact"
                variant={channel === 'shop' ? 'green' : 'purple'}
                showArrow={false}
                onClick={() => inputRef.current?.click()}
              >
                Choose CSV
              </ShiningButton>
            )}
            {stage === 'preview' &&
              (canImport ? (
                <ShiningButton
                  size="compact"
                  variant={channel === 'shop' ? 'green' : 'purple'}
                  showArrow={false}
                  loading={importing}
                  disabled={importing}
                  onClick={() => void importProducts()}
                >
                  {importing
                    ? 'Importing products...'
                    : `Import ${importableRows.length} product${
                        importableRows.length === 1 ? '' : 's'
                      }`}
                </ShiningButton>
              ) : (
                <ShiningButton
                  size="compact"
                  variant={channel === 'shop' ? 'green' : 'purple'}
                  showArrow={false}
                  onClick={() => {
                    returnToUpload()
                  }}
                >
                  <span className={styles.retryLabel}>
                    <RefreshCw size={16} aria-hidden="true" />
                    Retry
                  </span>
                </ShiningButton>
              ))}
            {stage === 'results' &&
              (failedRowCount > 0 ? (
                <ShiningButton
                  size="compact"
                  variant={channel === 'shop' ? 'green' : 'purple'}
                  showArrow={false}
                  loading={importing}
                  disabled={importing}
                  onClick={() => void importProducts()}
                >
                  Retry failed ({failedRowCount})
                </ShiningButton>
              ) : (
                <ShiningButton
                  size="compact"
                  variant={channel === 'shop' ? 'green' : 'purple'}
                  showArrow={false}
                  onClick={onClose}
                >
                  Done
                </ShiningButton>
              ))}
          </span>
        </DialogActions>
      </footer>
    </FadingDialog>
  )
}
