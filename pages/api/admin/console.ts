import type { NextApiRequest, NextApiResponse } from 'next'
import { ListingApiError } from '@/lib/listing-validation'
import { requireAdminUser, requireSameOriginWrite } from '@/lib/server/admin-auth'
import { createAdminClient } from '@/lib/supabase/server'
import { reportUuid, validReportKind, validReportStatus, validReportText } from '@/lib/shop-report'

export const config = { api: { bodyParser: { sizeLimit: '16kb' } } }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0')
  res.setHeader('X-Robots-Tag', 'noindex, nofollow')
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST')
    return res.status(405).json({ error: 'Method not allowed.' })
  }
  try {
    if (req.method === 'POST') requireSameOriginWrite(req)
    const client = createAdminClient({ req, res })
    const user = await requireAdminUser(client)
    let result
    if (req.method === 'POST') {
      const b = req.body
      if (!b || typeof b !== 'object' || Array.isArray(b) || Object.keys(b).some(k => !['reportId','decision','note','viewerId'].includes(k)) || b.viewerId !== user.id || !reportUuid(b.reportId) || !['upheld','dismissed'].includes(b.decision) || !validReportText(b.note) || !b.note.trim()) throw new ListingApiError('Invalid decision request.')
      result = await client.rpc('marketplace_decide_content_report', { p_report_id: b.reportId, p_decision: b.decision, p_note: b.note.trim() })
    } else {
      const view = req.query.view ?? 'overview'
      const status = req.query.status ?? 'pending'
      const kind = req.query.kind ?? 'all'
      const at = req.query.at ?? null
      const id = req.query.id ?? null
      if (!['overview','reports','audit'].some(v => v === view) || !validReportStatus(status) || !(kind === 'all' || validReportKind(kind)) || (at === null) !== (id === null) || (at !== null && (typeof at !== 'string' || at.length > 45 || !/^\d{4}-\d{2}-\d{2}T/.test(at) || !Number.isFinite(Date.parse(at)) || !reportUuid(id)))) throw new ListingApiError('Invalid admin page request.')
      const cursor = { p_limit: 25, p_cursor_at: at, p_cursor_id: id }
      if (view === 'overview') result = await client.rpc('marketplace_admin_overview')
      else if (view === 'reports') result = await client.rpc('marketplace_admin_reports', { ...cursor, p_status: status, p_kind: kind })
      else result = await client.rpc('marketplace_admin_report_audit', cursor)
    }
    if (result.error) {
      if (result.error.code === '42501') throw new ListingApiError('Admin permission required.', 403)
      if (result.error.code === '23505') throw new ListingApiError('Report already decided. Refresh the queue.', 409)
      if (result.error.code === '23514') throw new ListingApiError('Invalid admin request.')
      throw new ListingApiError('Admin service unavailable. Please retry.', 503)
    }
    if (req.method === 'POST') {
      if (result.data?.reportId !== req.body.reportId || result.data?.status !== req.body.decision) throw new ListingApiError('Unable to confirm decision.', 503)
    } else if (!result.data || result.data.access?.viewerId !== user.id || ((req.query.view === 'reports' || req.query.view === 'audit') && !Array.isArray(result.data.rows))) throw new ListingApiError('Invalid admin response.', 503)
    return res.status(200).json(result.data)
  } catch (error) {
    return res.status(error instanceof ListingApiError ? error.status : 500).json({ error: error instanceof ListingApiError ? error.message : 'Unable to complete admin request.' })
  }
}
