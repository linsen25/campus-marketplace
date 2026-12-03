import type { NextApiRequest, NextApiResponse } from 'next'
import { ListingApiError } from '@/lib/listing-validation'
import { requireAdminUser, requireSameOriginWrite } from '@/lib/server/admin-auth'
import { createAdminClient } from '@/lib/supabase/server'
import { reportUuid } from '@/lib/shop-report'
import { validCommunicationKind, validCommunicationMessage, validCommunicationPage } from '@/lib/admin-report-communication'
export const config = { api: { bodyParser: { sizeLimit: '16kb' } } }
export default async function handler(req:NextApiRequest,res:NextApiResponse) {
  res.setHeader('Cache-Control','private, no-store, max-age=0')
  res.setHeader('X-Robots-Tag','noindex, nofollow')
  if (req.method!=='GET' && req.method!=='POST') { res.setHeader('Allow','GET, POST'); return res.status(405).json({error:'Method not allowed.'}) }
  try {
    if (req.method==='POST') requireSameOriginWrite(req)
    const client=createAdminClient({req,res}), user=await requireAdminUser(client), reportId=req.query.reportId
    if (Object.keys(req.query).some(k=>k!=='reportId') || !reportUuid(reportId)) throw new ListingApiError('Invalid report request.')
    const b=req.body
    if (req.method==='POST' && (!b || typeof b!=='object' || Array.isArray(b) || Object.keys(b).some(k=>!['viewerId','kind','message'].includes(k)) || b.viewerId!==user.id || !validCommunicationKind(b.kind) || !validCommunicationMessage(b.message))) throw new ListingApiError('Invalid moderation message.')
    const result=req.method==='POST' ? await client.rpc('marketplace_admin_send_report_communication',{p_report_id:reportId,p_kind:b.kind,p_message:b.message.trim()}) : await client.rpc('marketplace_admin_report_communications',{p_report_id:reportId})
    if (result.error) throw new ListingApiError(result.error.code==='42501'?'Report communication permission required.':result.error.code==='23505'?'This communication is already recorded. Refresh before retrying.':result.error.code==='23514'?'Invalid or unavailable report communication.':'Moderation communication service unavailable. Please retry.',result.error.code==='42501'?403:result.error.code==='23505'?409:result.error.code==='23514'?400:503)
    if (!validCommunicationPage(result.data,reportId,user.id) || (req.method==='POST' && !result.data.rows.some(r=>r.kind===b.kind&&r.message===b.message.trim()))) throw new ListingApiError('Unable to confirm communication. Refresh before retrying.',503)
    return res.status(200).json(result.data)
  } catch(e) { return res.status(e instanceof ListingApiError?e.status:503).json({error:e instanceof ListingApiError?e.message:'Moderation communication unavailable.'}) }
}
