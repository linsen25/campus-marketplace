/** Offline candidate only. No provider calls or database authorization here.
 * Evidence must be loaded from trusted server-owned records, never request JSON.
 */
import { createHash } from 'node:crypto'

export const policyVersion = 'uu-public-content-draft-1'
export type Surface = 'listing_text' | 'listing_image' | 'shop_text' | 'shop_logo' | 'profile_text' | 'profile_avatar' | 'review_text' | 'review_image' | 'review_reply'
type Check = 'platform_rules' | 'harmful_content' | 'image_safety_triage'
type Status = 'allow' | 'review' | 'reject' | 'unavailable'
export type Subject = { ownerId: string; subjectId: string; surface: Surface; digest: string }
export type Evidence = Subject & { policy: string; check: Check; status: Status; expiresAt: number }
export type Decision = { status: 'allow' | 'review' | 'reject'; reason: string }
const checks: Readonly<Record<Surface, readonly Check[]>> = {
  listing_text: ['platform_rules', 'harmful_content'],
  listing_image: ['platform_rules', 'image_safety_triage', 'harmful_content'],
  shop_text: ['platform_rules', 'harmful_content'],
  shop_logo: ['image_safety_triage', 'harmful_content'],
  profile_text: ['platform_rules', 'harmful_content'],
  profile_avatar: ['image_safety_triage', 'harmful_content'],
  review_text: ['harmful_content'],
  review_image: ['image_safety_triage', 'harmful_content'],
  review_reply: ['harmful_content'],
}
export function digestContent(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}
export function evaluate(subject: Subject, rows: readonly Evidence[], now: number): Decision {
  if (!subject.ownerId || !subject.subjectId || !Object.prototype.hasOwnProperty.call(checks, subject.surface) || !/^[a-f0-9]{64}$/.test(subject.digest) || !Number.isFinite(now))
    return { status: 'review', reason: 'invalid_subject' }
  const matching = rows.filter(row => row.ownerId === subject.ownerId && row.subjectId === subject.subjectId && row.surface === subject.surface && row.digest === subject.digest && row.policy === policyVersion && Number.isFinite(row.expiresAt) && row.expiresAt > now)
  // No successful decision is inferred from a missing, stale or failed check.
  for (const check of checks[subject.surface]) {
    const evidence = matching.filter(row => row.check === check)
    if (evidence.some(row => row.status === 'reject')) return { status: 'reject', reason: check }
  }
  for (const check of checks[subject.surface]) {
    const evidence = matching.filter(row => row.check === check)
    if (evidence.length !== 1 || evidence[0].status !== 'allow') return { status: 'review', reason: check }
  }
  return { status: 'allow', reason: 'all_required_checks' }
}
