import type { NextApiRequest, NextApiResponse } from 'next'
import { ListingApiError } from '@/lib/listing-validation'
import { requireMarketplaceUser, requireSameOriginWrite } from '@/lib/server/marketplace-auth'
import { createMarketplaceClient } from '@/lib/supabase/server'
import { captureReportImage } from '@/lib/server/report-image-evidence'
import { reportUuid, validReportKind, validReportReason, validReportText } from '@/lib/shop-report'

export const config = { api: { bodyParser: { sizeLimit: '16kb' } } }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed.' })
  }
  try {
    requireSameOriginWrite(req)
    const client = createMarketplaceClient({ req, res })
    const user = await requireMarketplaceUser(client)
    const body = req.body
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(key => !['targetKind', 'targetId', 'actionId', 'reason', 'details', 'photoId'].includes(key)) ||
      !validReportKind(body.targetKind) || !reportUuid(body.targetId) || !reportUuid(body.actionId) ||
      !validReportReason(body.targetKind, body.reason) || !validReportText(body.details) ||
      (body.reason === 'other' && !body.details.trim()) || (body.reason === 'photo' ? !reportUuid(body.photoId) : body.photoId !== null))
      throw new ListingApiError('Choose a valid report reason and details.')
    const { data, error } = await client.rpc('marketplace_submit_content_report', {
      p_target_kind: body.targetKind, p_target_id: body.targetId, p_action_id: body.actionId, p_photo_id: body.photoId,
      p_reason: body.reason, p_details: body.details.trim(),
    })
    if (error) {
      if (error.code === '42501') throw new ListingApiError('A verified account is required.', 403)
      if (error.code === '23514') throw new ListingApiError('This item cannot be reported or the report is invalid.', 400)
      if (error.code === '23505') throw new ListingApiError('Report changed. Reopen the form and try again.', 409)
      if (error.code === 'P0001' && error.message === 'Report limit reached.')
        throw new ListingApiError('Report limit reached. Please try again later.', 429)
      throw new ListingApiError('Unable to submit your report. Please retry.', 503)
    }
    if (!data || !reportUuid(data.reportId) || !['received', 'already_pending'].includes(data.outcome))
      throw new ListingApiError('Unable to confirm submission. Please retry.', 503)
    // The report is committed independently. A failed capture is not a failed report.
    let evidenceStatus: string = 'none'
    if (['photo','logo','avatar'].includes(body.reason)) {
      try { evidenceStatus = await captureReportImage(data.reportId, user.id) }
      catch { evidenceStatus = 'unknown' }
    }
    return res.status(200).json({ reportId: data.reportId, outcome: data.outcome, evidenceStatus })
  } catch (error) {
    return res.status(error instanceof ListingApiError ? error.status : 500).json({
      error: error instanceof ListingApiError ? error.message : 'Unable to submit your report. Please retry.',
    })
  }
}
