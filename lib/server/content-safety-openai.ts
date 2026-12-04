import { digestContent, policyVersion, type Evidence, type Subject } from './content-safety-decision'

// Server-only candidate. Never import from client components. This module does
// not publish content or create a trusted database receipt by itself.
const endpoint = 'https://api.openai.com/v1/moderations'
const model = 'omni-moderation-latest'
const categories = ['harassment', 'harassment/threatening', 'hate', 'hate/threatening', 'illicit', 'illicit/violent', 'self-harm', 'self-harm/intent', 'self-harm/instructions', 'sexual', 'sexual/minors', 'violence', 'violence/graphic'] as const
const textSurfaces = new Set(['listing_text', 'shop_text', 'profile_text', 'review_text', 'review_reply'])
const imageSurfaces = new Set(['listing_image', 'shop_logo', 'profile_avatar', 'review_image'])
const maxImageBytes = 3 * 1024 * 1024
const maxTextBytes = 32 * 1024
const evidenceLifetimeMs = 15 * 60 * 1000
export type ModerationContent = { kind: 'text'; text: string } | { kind: 'image'; bytes: Uint8Array; mime: 'image/jpeg' | 'image/png' | 'image/webp' }
export type ModerationResult = { evidence: Evidence; code: string; providerModel?: string; flaggedCategories?: string[] }
type Options = { apiKey?: string; fetcher?: typeof fetch; now?: () => number; timeoutMs?: number }
function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null
}
function isKnownImage(content: Extract<ModerationContent, { kind: 'image' }>): boolean {
  const b = content.bytes
  if (!(b instanceof Uint8Array) || b.length < 12 || b.length > maxImageBytes) return false
  if (content.mime === 'image/jpeg') return b[0] === 255 && b[1] === 216 && b[2] === 255
  if (content.mime === 'image/png') return [137,80,78,71,13,10,26,10].every((v, i) => b[i] === v)
  if (content.mime === 'image/webp') return Buffer.from(b.subarray(0,4)).toString('ascii') === 'RIFF' && Buffer.from(b.subarray(8,12)).toString('ascii') === 'WEBP'
  return false
}

/** Call only with server-owned subject metadata, exact bytes, and trusted triage
 * evidence loaded by a future authorization layer. Do not accept evidence from
 * request JSON. Missing image triage prevents ANY network transmission. */
export async function moderatePublicContent(subject: Subject, content: ModerationContent, trustedImageTriage: readonly Evidence[] = [], options: Options = {}): Promise<ModerationResult> {
  const now = (options.now ?? Date.now)()
  const result = (status: Evidence['status'], code: string, extra: Pick<ModerationResult, 'providerModel' | 'flaggedCategories'> = {}): ModerationResult => ({
    evidence: { ...subject, policy: policyVersion, check: 'harmful_content', status, expiresAt: now + evidenceLifetimeMs }, code, ...extra,
  })
  if (!Number.isFinite(now) || !subject.ownerId || !subject.subjectId || !/^[a-f0-9]{64}$/.test(subject.digest)) return result('unavailable', 'invalid_subject')
  if (typeof window !== 'undefined') return result('unavailable', 'server_only')
  let input: unknown
  if (content.kind === 'text') {
    if (!textSurfaces.has(subject.surface) || typeof content.text !== 'string' || !content.text.trim() || Buffer.byteLength(content.text, 'utf8') > maxTextBytes || digestContent(Buffer.from(content.text, 'utf8')) !== subject.digest) return result('unavailable', 'invalid_text')
    input = [{ type: 'text', text: content.text }]
  } else if (content.kind === 'image') {
    if (!imageSurfaces.has(subject.surface) || !isKnownImage(content) || digestContent(content.bytes) !== subject.digest) return result('unavailable', 'invalid_image')
    const triage = trustedImageTriage.filter(row => row.check === 'image_safety_triage' && row.ownerId === subject.ownerId && row.subjectId === subject.subjectId && row.surface === subject.surface && row.digest === subject.digest && row.policy === policyVersion && Number.isFinite(row.expiresAt) && row.expiresAt > now)
    if (triage.length !== 1 || triage[0].status !== 'allow') return result('review', 'image_triage_required')
    // Live image transport stays disabled until an approved child-safety
    // screening authority is wired to a trusted persisted receipt.
    if (!options.fetcher) return result('review', 'image_transport_not_enabled')
    input = [{ type: 'image_url', image_url: { url: `data:${content.mime};base64,${Buffer.from(content.bytes).toString('base64')}` } }]
  } else return result('unavailable', 'invalid_content')
  const apiKey = (options.apiKey ?? process.env.OPENAI_API_KEY ?? '').trim()
  if (!apiKey) return result('unavailable', 'not_configured')
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), Math.max(1, Math.min(options.timeoutMs ?? 8000, 15000)))
  try {
    const response = await (options.fetcher ?? fetch)(endpoint, { method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model, input }), signal: controller.signal, redirect: 'error', cache: 'no-store' })
    if (!response.ok) return result('unavailable', response.status === 429 ? 'rate_limited' : 'provider_http_error')
    const data = record(await response.json())
    const rows = data?.results
    const item = Array.isArray(rows) && rows.length === 1 ? record(rows[0]) : null
    const flags = record(item?.categories)
    const scores = record(item?.category_scores)
    const types = record(item?.category_applied_input_types)
    if (!data || typeof data.model !== 'string' || !/^omni-moderation-(?:latest|\d{4}-\d{2}-\d{2})$/.test(data.model) || !item || typeof item.flagged !== 'boolean' || !flags || !scores || !types || !categories.every(k => typeof flags[k] === 'boolean' && typeof scores[k] === 'number' && Number.isFinite(scores[k]) && scores[k] >= 0 && scores[k] <= 1 && Array.isArray(types[k]) && (types[k] as unknown[]).every(v => v === 'text' || v === 'image'))) return result('unavailable', 'invalid_provider_response')
    // Text and image can have different supported categories. Require that the
    // core modality actually appears in the response; unsupported zeros alone
    // must never be treated as a completed check.
    const applicable = content.kind === 'text' ? categories : ['sexual', 'self-harm', 'self-harm/intent', 'self-harm/instructions', 'violence', 'violence/graphic']
    if (!applicable.every(k => (types[k] as unknown[]).includes(content.kind))) return result('unavailable', 'unsupported_input')
    const flaggedCategories = Object.keys(flags).filter(k => flags[k] === true)
    if (Object.values(flags).some(v => typeof v !== 'boolean')) return result('unavailable', 'invalid_provider_response')
    return result(item.flagged || flaggedCategories.length ? 'review' : 'allow', item.flagged || flaggedCategories.length ? 'provider_flagged' : 'provider_clear', { providerModel: data.model, flaggedCategories })
  } catch {
    // Never log provider response bodies, request content, image bytes or keys.
    return result('unavailable', controller.signal.aborted ? 'provider_timeout' : 'provider_unavailable')
  } finally { clearTimeout(timeout) }
}
