import type { NextApiRequest, NextApiResponse } from 'next'
import { ListingApiError } from '@/lib/listing-validation'
import { reportUuid } from '@/lib/shop-report'
import {
  validListingModerationRequest,
  validListingModerationStatus,
} from '@/lib/admin-listing-moderation'
import {
  requireAdminUser,
  requireSameOriginWrite,
} from '@/lib/server/admin-auth'
import { createAdminClient } from '@/lib/supabase/server'

export const config = { api: { bodyParser: { sizeLimit: '8kb' } } }
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0')
  res.setHeader('X-Robots-Tag', 'noindex, nofollow')
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST')
    return res.status(405).json({ error: 'Method not allowed.' })
  }
  try {
    if (req.method === 'POST') requireSameOriginWrite(req)
    const client = createAdminClient({ req, res }),
      user = await requireAdminUser(client)
    const reportId = req.query.reportId
    if (
      Object.keys(req.query).some((key) => !['reportId', 'targetId'].includes(key)) ||
      !reportUuid(reportId)
    )
      throw new ListingApiError('Invalid listing moderation request.')
    const targetId = req.query.targetId
    if (targetId !== undefined && !reportUuid(targetId)) throw new ListingApiError('Invalid moderation target.')
    const matches = (value: unknown) => validListingModerationStatus(value, reportId) && (targetId === undefined || value.listingId === targetId)
    if (req.method === 'GET') {
      const result = await client.rpc(
        'marketplace_admin_listing_moderation_status',
        { p_report_id: reportId }
      )
      if (result.error) throw rpcError(result.error.code)
      if (!matches(result.data))
        throw new ListingApiError('Invalid listing moderation response.', 503)
      return res.status(200).json({ ...result.data, viewerId: user.id })
    }
    if (
      !validListingModerationRequest(req.body) ||
      req.body.viewerId !== user.id
    )
      throw new ListingApiError('Invalid listing moderation request.')
    if (targetId !== undefined) {
      const bound = await client.rpc('marketplace_admin_listing_moderation_status', { p_report_id: reportId })
      if (bound.error) throw rpcError(bound.error.code)
      if (!matches(bound.data)) throw new ListingApiError('Moderation target changed. Refresh before acting.',409)
    }
    const result = await client.rpc('marketplace_admin_moderate_listing', {
      p_report_id: reportId,
      p_action_id: req.body.actionId,
      p_action: req.body.action,
      p_reason: req.body.reason.trim(),
    })
    if (result.error) throw rpcError(result.error.code)
    if (!matches(result.data))
      throw new ListingApiError('Unable to confirm listing moderation.', 503)
    return res.status(200).json({ ...result.data, viewerId: user.id })
  } catch (error) {
    return res
      .status(error instanceof ListingApiError ? error.status : 503)
      .json({
        error:
          error instanceof ListingApiError
            ? error.message
            : 'Listing moderation unavailable.',
      })
  }
}
function rpcError(code?: string) {
  if (code === '42501')
    return new ListingApiError('Administrator permission required.', 403)
  if (code === '23505' || code === '55P03' || code === '40001')
    return new ListingApiError(
      'Listing changed or has an active transaction. Refresh and try again.',
      409
    )
  if (code === '23514')
    return new ListingApiError(
      'Invalid or unavailable listing moderation request.'
    )
  return new ListingApiError(
    'Listing moderation unavailable. Please retry.',
    503
  )
}
