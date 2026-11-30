import { randomUUID } from 'crypto'

import { avatarRepository } from '@/lib/server/profile-avatar-repository'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

type CleanupRow = {
  orderId: string
  actionId: string
  slot: number
  path: string
}

function validRow(row: unknown): row is CleanupRow {
  if (!row || typeof row !== 'object') return false
  const candidate = row as Record<string, unknown>
  if (!(typeof candidate.orderId === 'string' && uuid.test(candidate.orderId) &&
    typeof candidate.actionId === 'string' && uuid.test(candidate.actionId) &&
    typeof candidate.slot === 'number' && Number.isInteger(candidate.slot) && candidate.slot >= 1 && candidate.slot <= 6 &&
    typeof candidate.path === 'string')) return false
  return new RegExp(
    `^[0-9a-f-]{36}/${candidate.orderId.toLowerCase()}/${candidate.actionId.toLowerCase()}/${candidate.slot}\\.webp$`,
    'i'
  ).test(candidate.path)
}

/**
 * Service-role only durable cleanup. The database grants a lease before this
 * function touches Storage and only removes its queue row after deletion.
 */
export async function cleanupReviewPhotoUploads(limit = 25) {
  const repository = avatarRepository()
  const lease = randomUUID()
  const claimed = await repository.client.rpc('marketplace_claim_review_photo_cleanup', {
    p_limit: limit,
    p_lease: lease,
  })
  if (claimed.error || !Array.isArray(claimed.data)) return { claimed: 0, deleted: 0 }

  let deleted = 0
  const storage = repository.client.storage.from('review-photos')
  for (const row of claimed.data) {
    if (!validRow(row)) continue
    const removed = await storage.remove([row.path])
    if (removed.error) continue
    const finished = await repository.client.rpc('marketplace_finish_review_photo_cleanup', {
      p_order_id: row.orderId,
      p_action_id: row.actionId,
      p_slot: row.slot,
      p_lease: lease,
    })
    if (!finished.error) deleted += 1
  }
  return { claimed: claimed.data.length, deleted }
}
