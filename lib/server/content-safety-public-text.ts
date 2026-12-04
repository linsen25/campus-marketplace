import { digestContent, evaluate, type Decision, type Evidence, type Subject } from './content-safety-decision'
import { inspectPlatformText, type PlatformResult } from './content-safety-platform-rules'
import { moderatePublicContent, type ModerationResult } from './content-safety-openai'

type TextSurface = 'listing_text' | 'shop_text' | 'profile_text' | 'review_text' | 'review_reply'
type TextSubject = { ownerId: string; subjectId: string; surface: TextSurface }
export type PublicTextCandidate = { subject: Subject; decision: Decision; evidence: Evidence[]; platform?: PlatformResult; provider?: ModerationResult }

/** Internal, server-only composition. Input must be extracted by a future
 * trusted write authority from the actual content being submitted. Not a
 * publish endpoint, signed receipt, persisted record or client authorization.
 */
export async function inspectPublicText(identity: TextSubject, text: string, options: Parameters<typeof moderatePublicContent>[3] = {}): Promise<PublicTextCandidate> {
  const now = (options.now ?? Date.now)()
  const subject: Subject = { ...identity, digest: typeof text === 'string' ? digestContent(Buffer.from(text, 'utf8')) : '' }
  const evidence: Evidence[] = []
  const output: PublicTextCandidate = { subject, evidence, decision: { status: 'review', reason: 'invalid_subject' } }
  if (typeof window !== 'undefined' || !identity.ownerId || !identity.subjectId || !Number.isFinite(now) ||
      !['listing_text', 'shop_text', 'profile_text', 'review_text', 'review_reply'].includes(identity.surface) ||
      typeof text !== 'string' || !text.trim() || Buffer.byteLength(text, 'utf8') > 32 * 1024) return output
  if (['listing_text', 'shop_text', 'profile_text'].includes(identity.surface)) {
    const platform = inspectPlatformText(subject, text, now)
    output.platform = platform
    evidence.push(platform.evidence)
    // An unresolved platform rule is enough to hold the submission. Avoid an
    // unnecessary third-party request. A future human review must be explicit.
    if (platform.evidence.status !== 'allow') {
      output.decision = evaluate(subject, evidence, now)
      return output
    }
  }
  const provider = await moderatePublicContent(subject, { kind: 'text', text }, [], options)
  output.provider = provider
  evidence.push(provider.evidence)
  output.decision = evaluate(subject, evidence, (options.now ?? Date.now)())
  return output
}
