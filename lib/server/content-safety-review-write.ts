import { createClient } from '@supabase/supabase-js'
import { ListingApiError } from '@/lib/listing-validation'
import type { MarketplaceClient } from '@/lib/supabase/server'
import type { ReviewSubjectType } from '@/types/review'
import { inspectPublicText } from './content-safety-public-text'
import { policyVersion } from './content-safety-decision'

type ReviewInput = {
  subjectType: ReviewSubjectType
  ratingUnits: number
  comment: string
  quickTags: string[]
  actionId: string
}
export type PublicTextSafetyInput = {
  surface:
    | 'listing_text'
    | 'shop_text'
    | 'profile_text'
    | 'review_text'
    | 'review_reply'
  subjectKey: string
  text: string
}
const unavailable = () =>
  new ListingApiError(
    'Content safety service is temporarily unavailable. Please retry.',
    503
  )

// The database migration publishes this RPC in the same transaction as the
// receipt triggers.  This is deliberately a database contract check, rather
// than a client-controlled feature gate: after the triggers exist, the API
// must obtain a receipt or fail closed.  Before the migration exists we keep
// legacy review writes working, unless an operator explicitly stages enforce.
export async function contentSafetyEnforced(client: MarketplaceClient) {
  const { data, error } = await client.rpc(
    'marketplace_review_content_safety_status'
  )
  if (error) {
    if (
      error.code === 'PGRST202' &&
      process.env.UU_REVIEW_CONTENT_SAFETY_ENABLED !== '1'
    )
      return false
    throw unavailable()
  }
  if (data !== true) throw unavailable()
  return true
}

// Match PostgreSQL btrim(text): only ASCII space, not JS trim's wider Unicode set.
export function normalizedReviewComment(text: string) {
  return text.replace(/^ +| +$/g, '')
}

async function recordDecision(
  ownerId: string,
  subjectId: string,
  surface: PublicTextSafetyInput['surface'],
  text: string
) {
  if (!text) return
  if (!text.trim())
    throw new ListingApiError(
      'Enter meaningful review text or leave the optional comment empty.',
      400
    )
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SECRET_KEY
  if (
    typeof window !== 'undefined' ||
    url !== 'https://uqhyjpjiznpgomuizfqe.supabase.co' ||
    !key ||
    !/^sb_secret_[A-Za-z0-9_-]+$/.test(key)
  )
    throw unavailable()
  const checkedAt = Date.now()
  const result = await inspectPublicText({ ownerId, subjectId, surface }, text)
  const evidence = result.evidence.find(
    (row) => row.check === 'harmful_content'
  )
  if (!evidence) throw unavailable()
  const decision =
    evidence.status === 'unavailable' ? 'unavailable' : result.decision.status
  const service = createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  })
  const { error } = await service.rpc(
    'marketplace_record_content_safety_text',
    {
      p_owner_id: ownerId,
      p_surface: surface,
      p_subject_key: subjectId,
      p_digest: result.subject.digest,
      p_policy_version: policyVersion,
      p_decision: decision,
      p_checked_at: new Date(checkedAt).toISOString(),
      p_expires_at: new Date(
        Math.min(evidence.expiresAt, checkedAt + 15 * 60 * 1000)
      ).toISOString(),
    }
  )
  if (error || decision === 'unavailable') throw unavailable()
  if (decision !== 'allow')
    throw new ListingApiError(
      'This text cannot be published automatically. Please revise it and retry.',
      422
    )
}

/** Shared trusted-server receipt signer. Do not call from browser code. */
export async function preparePublicTextSafety(
  client: MarketplaceClient,
  ownerId: string,
  inputs: readonly PublicTextSafetyInput[],
  contractChecked = false
) {
  if (!contractChecked && !(await contentSafetyEnforced(client))) return
  await Promise.all(
    inputs.map((input) => {
      if (!input.text.trim())
        throw new ListingApiError('Public text cannot be blank.', 400)
      return recordDecision(
        ownerId,
        input.subjectKey,
        input.surface,
        input.text
      )
    })
  )
}

export async function prepareReviewText(
  client: MarketplaceClient,
  ownerId: string,
  orderId: string,
  reviews: readonly ReviewInput[]
) {
  if (!(await contentSafetyEnforced(client))) return
  // Validate all subjects before any provider transfer; existing identical commands
  // are returned to the existing RPC for authoritative idempotent handling.
  const pending: ReviewInput[] = []
  for (const r of reviews) {
    const { data, error } = await client.rpc(
      'marketplace_review_content_preflight',
      {
        p_order_id: orderId,
        p_subject_type: r.subjectType,
        p_rating_units: r.ratingUnits,
        p_comment: r.comment,
        p_quick_tags: r.quickTags,
        p_action_id: r.actionId,
      }
    )
    if (error) {
      if (error.code === '42501')
        throw new ListingApiError(
          'Review is not permitted for this account.',
          403
        )
      if (error.code === '23505')
        throw new ListingApiError(
          'This review conflicts with a previous submission.',
          409
        )
      if (error.code === '23514')
        throw new ListingApiError(
          'Review is not eligible or has invalid tags.',
          400
        )
      throw unavailable()
    }
    if (data === 'new') pending.push(r)
    else if (data !== 'existing') throw unavailable()
  }
  await preparePublicTextSafety(
    client,
    ownerId,
    pending
      .map((r) => ({
        surface: 'review_text' as const,
        subjectKey: `${orderId.toLowerCase()}:${r.subjectType}`,
        text: normalizedReviewComment(r.comment),
      }))
      .filter((item) => item.text.length > 0),
    true
  )
}

export async function prepareReviewReply(
  client: MarketplaceClient,
  ownerId: string,
  reviewId: string,
  reply: string
) {
  if (!(await contentSafetyEnforced(client))) return
  const { data, error } = await client.rpc(
    'marketplace_review_reply_content_preflight',
    { p_review_id: reviewId }
  )
  if (error || data !== true) {
    if (error?.code === '42501')
      throw new ListingApiError('Review reply is not permitted.', 403)
    if (error?.code === '23505')
      throw new ListingApiError('A reply has already been submitted.', 409)
    throw unavailable()
  }
  await preparePublicTextSafety(
    client,
    ownerId,
    [
      {
        surface: 'review_reply',
        subjectKey: reviewId.toLowerCase(),
        text: reply,
      },
    ],
    true
  )
}
