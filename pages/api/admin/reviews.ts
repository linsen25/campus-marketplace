import type { NextApiRequest, NextApiResponse } from 'next'
import { ListingApiError } from '@/lib/listing-validation'
import { requireAdminUser, requireSameOriginWrite } from '@/lib/server/admin-auth'
import { createAdminClient } from '@/lib/supabase/server'
import { reportUuid, validReportText } from '@/lib/shop-report'

const statuses = ['all','visible','hidden','removed']
const kinds = ['all','resale_seller','shop','resale_product','shop_product']
export const config = { api: { bodyParser: { sizeLimit: '16kb' } } }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control','private, no-store, max-age=0')
  res.setHeader('X-Robots-Tag','noindex, nofollow')
  if (req.method !== 'GET' && req.method !== 'POST') { res.setHeader('Allow','GET, POST'); return res.status(405).json({error:'Method not allowed.'}) }
  try {
    if (req.method === 'POST') requireSameOriginWrite(req)
    const client = createAdminClient({req,res})
    const user = await requireAdminUser(client)
    let result
    if (req.method === 'POST') {
      const b = req.body
      if (!b || typeof b !== 'object' || Array.isArray(b) || Object.keys(b).some(k => !['viewerId','reviewId','actionId','expected','next','note'].includes(k)) || b.viewerId !== user.id || !reportUuid(b.reviewId) || !reportUuid(b.actionId) || !['visible','hidden'].includes(b.expected) || !['visible','hidden'].includes(b.next) || b.expected === b.next || !validReportText(b.note) || !b.note.trim()) throw new ListingApiError('Invalid review action.')
      result = await client.rpc('marketplace_admin_set_review_status',{p_review_id:b.reviewId,p_action_id:b.actionId,p_expected:b.expected,p_next:b.next,p_note:b.note.trim()})
    } else {
      const {view='reviews',status='all',kind='all',at=null,id=null,reportId=null} = req.query
      if (reportId !== null && (!reportUuid(reportId) || view !== 'reviews' || status !== 'all' || kind !== 'all' || at !== null || id !== null)) throw new ListingApiError('Invalid reported review request.')
      if ((view !== 'reviews' && view !== 'audit') || typeof status !== 'string' || !statuses.includes(status) || typeof kind !== 'string' || !kinds.includes(kind) || (at === null)!==(id === null) || (at !== null && (typeof at !== 'string' || at.length>45 || !/^\d{4}-\d{2}-\d{2}T/.test(at) || !Number.isFinite(Date.parse(at)) || !reportUuid(id)))) throw new ListingApiError('Invalid review page.')
      const cursor = {p_limit:25,p_cursor_at:at,p_cursor_id:id}
      result = reportId !== null ? await client.rpc('marketplace_admin_reported_review',{p_report_id:reportId}) : view === 'audit' ? await client.rpc('marketplace_admin_review_audit',cursor) : await client.rpc('marketplace_admin_reviews',{...cursor,p_status:status,p_kind:kind})
      if (!result.error && reportId !== null && (result.data?.reportId !== reportId || result.data?.access?.reports !== true || !Array.isArray(result.data?.rows) || result.data.rows.length !== 1 || result.data.next !== null)) throw new ListingApiError('Invalid reported review response.',503)
    }
    if (result.error) {
      const code=result.error.code
      throw new ListingApiError(code==='42501'?'Admin permission required.':code==='23505'?'Review changed. Refresh to reconcile.':code==='23514'?'Invalid review request.':'Review service unavailable.',code==='42501'?403:code==='23505'?409:code==='23514'?400:503)
    }
    if (req.method==='POST') {
      if (result.data?.reviewId!==req.body.reviewId || result.data?.actionId!==req.body.actionId || result.data?.status!==req.body.next) throw new ListingApiError('Unable to confirm review action.',503)
    } else if (!result.data || result.data.access?.viewerId!==user.id || !Array.isArray(result.data.rows) || (req.query.view==='audit' ? !result.data.access.audit : !result.data.access.platform)) throw new ListingApiError('Invalid review response.',503)
    return res.status(200).json(result.data)
  } catch (error) { return res.status(error instanceof ListingApiError?error.status:500).json({error:error instanceof ListingApiError?error.message:'Unable to complete review request.'}) }
}
