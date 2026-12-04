import type { NextApiRequest, NextApiResponse } from 'next'
import { ListingApiError } from '@/lib/listing-validation'
import { requireAdminUser } from '@/lib/server/admin-auth'
import { createAdminClient } from '@/lib/supabase/server'
import { auditPageSize, mergeAuditPages, parseAuditCursor, readAuditSource } from '@/lib/admin-audit'
import type { AdminCursor } from '@/lib/admin-console'
import type { AuditSource } from '@/lib/admin-audit'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0')
  res.setHeader('X-Robots-Tag', 'noindex, nofollow')
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ error: 'Method not allowed.' }) }
  try {
    const client = createAdminClient({ req, res })
    const user = await requireAdminUser(client)
    let before
    try {
      if (Object.keys(req.query).some(key => !['reportAt','reportId','reviewAt','reviewId','mailAt','mailId','contentSafetyAt','contentSafetyId'].includes(key))) throw new Error('Invalid audit query.')
      before = { report: parseAuditCursor(req.query.reportAt, req.query.reportId), review: parseAuditCursor(req.query.reviewAt, req.query.reviewId), mail: parseAuditCursor(req.query.mailAt, req.query.mailId), contentSafety: parseAuditCursor(req.query.contentSafetyAt, req.query.contentSafetyId) }
    } catch { throw new ListingApiError('Invalid audit page request.') }
    const load = async (source: AuditSource, cursor: AdminCursor | null) => {
      const rpc = source === 'report' ? 'marketplace_admin_report_audit' : source === 'review' ? 'marketplace_admin_review_audit' : source === 'mail' ? 'marketplace_admin_remediation_audit' : 'marketplace_admin_content_safety_audit'
      const result = await client.rpc(rpc, { p_limit: auditPageSize, p_cursor_at: cursor?.at ?? null, p_cursor_id: cursor?.id ?? null })
      if ((source === 'mail' || source === 'contentSafety') && result.error?.code === 'PGRST202' && cursor === null) return null
      if (result.error) throw new ListingApiError(result.error.code === '42501' ? 'Audit permission required.' : 'Audit service unavailable. Please retry.', result.error.code === '42501' ? 403 : 503)
      return readAuditSource(result.data, source, user.id, cursor)
    }
    // All three RPCs independently enforce audit permission and conflict exclusions.
    const report = await load('report', before.report)
    const review = await load('review', before.review)
    if (!report || !review) throw new ListingApiError('Audit service unavailable.',503)
    const mail = await load('mail', before.mail)
    const contentSafety = await load('contentSafety', before.contentSafety)
    // During staged migration installation only, retain the previous sources and mark their absence.
    const empty = {access:report.access,rows:[],next:null}
    return res.status(200).json({...mergeAuditPages(report, review, mail ?? empty, contentSafety ?? empty, before), mailAvailable:mail !== null, contentSafetyAvailable:contentSafety !== null})
  } catch (e) {
    return res.status(e instanceof ListingApiError ? e.status : 503).json({ error: e instanceof ListingApiError ? e.message : 'Audit service unavailable. Please retry.' })
  }
}
