import type { NextApiRequest, NextApiResponse } from 'next'
import { ListingApiError } from '@/lib/listing-validation'
import { requireMarketplaceUser, requireSameOriginWrite } from '@/lib/server/marketplace-auth'
import { createMarketplaceClient } from '@/lib/supabase/server'
import { reportUuid, validReportStatus, validReportText } from '@/lib/shop-report'

export const config = { api: { bodyParser: { sizeLimit: '16kb' } } }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST')
    return res.status(405).json({ error: 'Method not allowed.' })
  }
  try {
    if (req.method === 'POST') requireSameOriginWrite(req)
    const client = createMarketplaceClient({ req, res })
    await requireMarketplaceUser(client)
    let result
    if (req.method === 'GET') {
      const status = req.query.status ?? 'pending'
      if (!validReportStatus(status)) throw new ListingApiError('Invalid report status.')
      result = await client.rpc('marketplace_list_content_reports', { p_status: status })
    } else {
      const b = req.body
      if (!b || typeof b !== 'object' || Array.isArray(b) ||
        Object.keys(b).some(key => !['reportId', 'decision', 'note'].includes(key)) ||
        !reportUuid(b.reportId) || !['dismissed', 'upheld'].includes(b.decision) ||
        !validReportText(b.note) || !b.note.trim())
        throw new ListingApiError('A decision and note are required.')
      result = await client.rpc('marketplace_decide_content_report', {
        p_report_id: b.reportId, p_decision: b.decision, p_note: b.note.trim(),
      })
    }
    if (result.error) {
      if (result.error.code === '42501') throw new ListingApiError('Report moderation permission required.', 403)
      if (result.error.code === '23505') throw new ListingApiError('Report already decided. Refresh the queue.', 409)
      if (result.error.code === '23514') throw new ListingApiError('Invalid moderation request.')
      throw new ListingApiError('Unable to complete moderation request. Please retry.', 503)
    }
    if (req.method === 'GET' && !Array.isArray(result.data)) throw new ListingApiError('Unable to load queue.', 503)
    if (req.method === 'POST' && (!result.data || result.data.reportId !== req.body.reportId || result.data.status !== req.body.decision))
      throw new ListingApiError('Unable to confirm decision. Please retry.', 503)
    return res.status(200).json(result.data)
  } catch (error) {
    return res.status(error instanceof ListingApiError ? error.status : 500).json({
      error: error instanceof ListingApiError ? error.message : 'Unable to complete moderation request.',
    })
  }
}
