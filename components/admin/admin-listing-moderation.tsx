import { useCallback, useEffect, useRef, useState } from 'react'
import ShiningButton from '@/components/animata/button/shining-button'
import { useAdminReadCache } from '@/lib/admin-read-cache'
import {
  moderationBlockMessage,
  validListingModerationStatus,
} from '@/lib/admin-listing-moderation'
import type {
  ListingModerationAction,
  ListingModerationStatus,
} from '@/lib/admin-listing-moderation'
import styles from './admin-console.module.css'

export default function AdminListingModeration({
  reportId,
  viewerId,
  targetId,
  onChanged,
}: {
  reportId: string
  viewerId: string
  targetId?: string
  onChanged?: () => void
}) {
  const cache = useAdminReadCache(),
    request = cache.request
  const path = `/api/admin/listing-moderation?reportId=${encodeURIComponent(
    reportId
  )}${targetId ? `&targetId=${encodeURIComponent(targetId)}` : ''}`
  const [data, setData] = useState<ListingModerationStatus | null>(null)
  const [reason, setReason] = useState('')
  const [action, setAction] = useState<ListingModerationAction | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(true),
    [error, setError] = useState(''),
    [epoch, setEpoch] = useState(0)
  const requestId = useRef(0),
    pending = useRef(false)
  const accept = useCallback(
    (value: unknown) => {
      if (!validListingModerationStatus(value, reportId) || (targetId !== undefined && (value.listingId !== targetId || (value as { viewerId?: string }).viewerId !== viewerId)))
        throw new Error('Listing moderation state changed.')
      setData(value)
    },
    [reportId, targetId, viewerId]
  )
  useEffect(() => {
    const id = ++requestId.current
    let active = true
    setBusy(true)
    setError('')
    setData(null)
    setAction(null)
    setConfirmed(false)
    void request<unknown>(path, 'GET')
      .then((value) => {
        if (active && id === requestId.current) accept(value)
      })
      .catch((value) => {
        if (active && id === requestId.current)
          setError(
            value instanceof Error
              ? value.message
              : 'Unable to load listing moderation.'
          )
      })
      .finally(() => {
        if (active && id === requestId.current) setBusy(false)
      })
    return () => {
      active = false
    }
  }, [path, request, epoch, accept])
  const submit = async () => {
    if (
      !data ||
      !action ||
      !confirmed ||
      !reason.trim() ||
      reason.trim().length > 1000 ||
      pending.current ||
      busy
    )
      return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      const value = await request<unknown>(path, 'POST', {
        viewerId,
        actionId: crypto.randomUUID(),
        action,
        reason: reason.trim(),
      })
      accept(value)
      setAction(null)
      setReason('')
      setConfirmed(false)
      cache.clear()
      onChanged?.()
    } catch (value) {
      setError(
        value instanceof Error
          ? value.message
          : 'Unable to confirm listing moderation.'
      )
      setData(null)
      setConfirmed(false)
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  const chosen = action === 'remove' ? 'Remove listing' : 'Restore listing'
  return (
    <section className={styles.decision}>
      <h3>Listing moderation</h3>
      <p className={styles.intro}>
        This is reversible and does not cancel active Offers or Orders. A reason
        and explicit confirmation are required.
      </p>
      {busy && <p aria-busy="true">Checking listing state…</p>}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {error && !data && !busy && (
        <div className={styles.reportDecisionActions}>
          <ShiningButton
            variant="outline"
            size="compact"
            showArrow={false}
            onClick={() => setEpoch((value) => value + 1)}
          >
            Refresh listing status
          </ShiningButton>
        </div>
      )}
      {data && (
        <>
          <p className={styles.metricNote}>
            Current state:{' '}
            <strong>
              {data.status === 'removed'
                ? 'Removed from public marketplace'
                : 'Not removed by UU'}
            </strong>
          </p>
          {data.blockReason && (
            <p className={styles.error} role="status">
              {moderationBlockMessage(data.blockReason)}
            </p>
          )}
          {!action && (
            <div className={styles.reportDecisionActions}>
              {data.canRemove && (
                <ShiningButton
                  variant="red"
                  size="compact"
                  showArrow={false}
                  disabled={busy}
                  onClick={() => {
                    setAction('remove')
                    setConfirmed(false)
                  }}
                >
                  Remove listing
                </ShiningButton>
              )}
              {data.canRestore && (
                <ShiningButton
                  variant="purple"
                  size="compact"
                  showArrow={false}
                  disabled={busy}
                  onClick={() => {
                    setAction('restore')
                    setConfirmed(false)
                  }}
                >
                  Restore listing
                </ShiningButton>
              )}
              <ShiningButton
                variant="outline"
                size="compact"
                showArrow={false}
                disabled={busy}
                onClick={() => setEpoch((value) => value + 1)}
              >
                Refresh
              </ShiningButton>
            </div>
          )}
          {action && (
            <div className={styles.reportMailPreview}>
              <h4>{chosen}</h4>
              <label>
                Reason (required)
                <textarea
                  value={reason}
                  maxLength={1000}
                  disabled={busy}
                  placeholder="Record the moderation reason…"
                  onChange={(event) => {
                    setReason(event.target.value)
                    setConfirmed(false)
                  }}
                />
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={confirmed}
                  disabled={busy}
                  onChange={(event) => setConfirmed(event.target.checked)}
                />{' '}
                I confirm this change is appropriate and will not cancel any
                active transaction.
              </label>
              <div className={styles.reportDecisionActions}>
                <ShiningButton
                  variant="outline"
                  showArrow={false}
                  disabled={busy}
                  onClick={() => {
                    setAction(null)
                    setConfirmed(false)
                  }}
                >
                  Cancel
                </ShiningButton>
                <ShiningButton
                  variant={action === 'remove' ? 'red' : 'purple'}
                  showArrow={false}
                  loading={busy}
                  disabled={busy || !confirmed || !reason.trim()}
                  onClick={() => void submit()}
                >
                  {chosen}
                </ShiningButton>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  )
}
