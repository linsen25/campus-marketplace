import { useCallback, useEffect, useRef, useState } from 'react'
import ShiningButton from '@/components/animata/button/shining-button'
import { useAdminReadCache } from '@/lib/admin-read-cache'
import {
  subjectModerationBlockMessage,
  validSubjectModerationStatus,
} from '@/lib/admin-subject-moderation'
import type {
  SubjectModerationAction,
  SubjectModerationStatus,
} from '@/lib/admin-subject-moderation'
import styles from './admin-console.module.css'

export default function AdminSubjectModeration({
  reportId,
  viewerId,
  targetId,
  targetKind,
  onChanged,
}: {
  reportId: string
  viewerId: string
  targetId?: string
  targetKind?: 'shop' | 'seller'
  onChanged?: () => void
}) {
  const cache = useAdminReadCache(),
    request = cache.request
  const path = `/api/admin/subject-moderation?reportId=${encodeURIComponent(
    reportId
  )}${targetId ? `&targetId=${encodeURIComponent(targetId)}` : ''}${targetKind ? `&targetKind=${targetKind}` : ''}`
  const [data, setData] = useState<SubjectModerationStatus | null>(null)
  const [reason, setReason] = useState(''),
    [action, setAction] = useState<SubjectModerationAction | null>(null)
  const [confirmed, setConfirmed] = useState(false),
    [busy, setBusy] = useState(true),
    [error, setError] = useState(''),
    [epoch, setEpoch] = useState(0)
  const pending = useRef(false),
    requestId = useRef(0)
  const accept = useCallback(
    (value: unknown) => {
      if (!validSubjectModerationStatus(value, reportId) || (targetId !== undefined && (value.subjectId !== targetId || (value as { viewerId?: string }).viewerId !== viewerId || value.subjectKind !== targetKind)))
        throw new Error('Subject moderation state changed.')
      setData(value)
    },
    [reportId, targetId, viewerId, targetKind]
  )
  useEffect(() => {
    const id = ++requestId.current
    let active = true
    setBusy(true)
    setData(null)
    setError('')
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
              : 'Unable to load subject moderation.'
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
      busy ||
      pending.current
    )
      return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      accept(
        await request<unknown>(path, 'POST', {
          viewerId,
          actionId: crypto.randomUUID(),
          action,
          reason: reason.trim(),
        })
      )
      setAction(null)
      setReason('')
      setConfirmed(false)
      cache.clear()
      onChanged?.()
    } catch (value) {
      setError(
        value instanceof Error
          ? value.message
          : 'Unable to confirm subject moderation.'
      )
      setData(null)
      setConfirmed(false)
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  const pause = data?.subjectKind === 'shop',
    chosen =
      action === 'pause'
        ? 'Pause Shop'
        : action === 'resume'
        ? 'Resume Shop'
        : action === 'restrict'
        ? 'Restrict new transactions'
        : 'Restore new transactions'
  return (
    <section className={styles.decision}>
      <h3>{pause ? 'Shop moderation' : 'Seller transaction restriction'}</h3>
      <p className={styles.intro}>
        This is reversible. It does not cancel active Offers or Orders; a reason
        and explicit confirmation are required.
      </p>
      {busy && <p aria-busy="true">Checking moderation state…</p>}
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
            Refresh moderation status
          </ShiningButton>
        </div>
      )}
      {data && (
        <>
          <p className={styles.metricNote}>
            Current state:{' '}
            <strong>
              {data.status === 'paused'
                ? 'Shop paused'
                : data.status === 'restricted'
                ? 'New transactions restricted'
                : 'No active administrative restriction'}
            </strong>
          </p>
          {data.blockReason && (
            <p className={styles.error} role="status">
              {subjectModerationBlockMessage(data.blockReason)}
            </p>
          )}
          {!action && (
            <div className={styles.reportDecisionActions}>
              {data.canRestrict && (
                <ShiningButton
                  variant="red"
                  size="compact"
                  showArrow={false}
                  disabled={busy}
                  onClick={() => {
                    setAction(pause ? 'pause' : 'restrict')
                    setConfirmed(false)
                  }}
                >
                  {pause ? 'Pause Shop' : 'Restrict transactions'}
                </ShiningButton>
              )}
              {data.canRestore && (
                <ShiningButton
                  variant="purple"
                  size="compact"
                  showArrow={false}
                  disabled={busy}
                  onClick={() => {
                    setAction(pause ? 'resume' : 'restore')
                    setConfirmed(false)
                  }}
                >
                  {pause ? 'Resume Shop' : 'Restore transactions'}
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
                I confirm this action will not cancel active transactions.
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
                  variant={
                    action === 'pause' || action === 'restrict'
                      ? 'red'
                      : 'purple'
                  }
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
