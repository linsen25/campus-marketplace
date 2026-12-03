import type { NextApiRequest, NextApiResponse } from 'next'
import { ListingApiError } from '@/lib/listing-validation'
import { requireAdminUser, requireSameOriginWrite } from '@/lib/server/admin-auth'
import { createAdminClient } from '@/lib/supabase/server'
import { configuredUuProjectRef, marketplaceTestUrl } from '@/lib/marketplace-test-environment'
import { reportUuid, validReportText } from '@/lib/shop-report'
async function withDeadline<T>(ms: number, task: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  try { return await task(controller.signal) }
  finally { clearTimeout(timer) }
}
export const config = { api: { bodyParser: { sizeLimit: '12kb' } } }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control','private, no-store, max-age=0')
  res.setHeader('X-Robots-Tag','noindex, nofollow')
  if (req.method !== 'GET' && req.method !== 'POST') { res.setHeader('Allow','GET, POST'); return res.status(405).json({ error:'Method not allowed.' }) }
  try {
    if (req.method === 'POST') requireSameOriginWrite(req)
    const { reportId } = req.query
    if (!reportUuid(reportId) || Object.keys(req.query).some(k => k !== 'reportId')) throw new ListingApiError('Invalid mail request.')
    const ref = configuredUuProjectRef()
    if (!ref) throw new ListingApiError('UU configuration required.',503)
    const client = createAdminClient({req,res}), user = await requireAdminUser(client)
    const status = async () => {
      const result = await client.rpc('marketplace_admin_remediation_status',{p_report_id:reportId})
      if (result.error) throw new ListingApiError('Remediation status unavailable.', result.error.code === '42501' ? 403 : 503)
      const data = result.data
      if (!data || data.reportId !== reportId || data.viewerId !== user.id || !['none','sending','accepted','retryable','failed','expired'].includes(data.state) || !Number.isInteger(data.attempts) || data.attempts < 0 || data.attempts > 5 || (data.instruction !== null && !validReportText(data.instruction)) || (data.blocked !== null && !['recipient_unavailable','email_opt_out'].includes(data.blocked)) || (data.retryAt !== null && (typeof data.retryAt !== 'string' || !Number.isFinite(Date.parse(data.retryAt)))) || (data.errorCode !== null && !['timeout','rate_limited','provider_unavailable','provider_rejected','retry_window_exhausted','recipient_changed'].includes(data.errorCode))) throw new ListingApiError('Invalid mail status.',503)
      return { reportId, viewerId:user.id, state:data.state, attempts:data.attempts, blocked:data.blocked ?? null, retryAt:data.retryAt ?? null, errorCode:data.errorCode ?? null, instruction:data.instruction ?? null }
    }
    if (req.method === 'GET') return res.status(200).json(await status())
    const body = req.body
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(k => !['viewerId','instruction'].includes(k)) || body.viewerId !== user.id || (body.instruction !== null && (!validReportText(body.instruction) || !body.instruction.trim()))) throw new ListingApiError('Invalid mail request.')
    const before = await status()
    if (before.blocked || ['accepted','failed','expired','sending'].includes(before.state)) return res.status(200).json(before)
    if ((before.state === 'none') !== (body.instruction !== null)) throw new ListingApiError('Refresh status before sending.',409)
    const { data: sessionData, error } = await client.auth.getSession()
    const session = sessionData.session, apiKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    if (error || !session || session.user.id !== user.id || !apiKey) throw new ListingApiError('Sign in again.',401)
    const receipt = await withDeadline(35000, async signal => {
      const response = await fetch(`${marketplaceTestUrl(ref)}/functions/v1/admin-remediation-email`,{ method:'POST', headers:{ apikey:apiKey, Authorization:`Bearer ${session.access_token}`, 'Content-Type':'application/json' }, body:JSON.stringify({reportId,instruction:body.instruction}), signal })
      if (!response.ok) throw new ListingApiError('Mail service unavailable or access changed. Refresh status.',response.status === 401 || response.status === 403 ? 403 : response.status === 400 ? 400 : 503)
      return await response.json()
    })
    if (receipt?.reportId !== reportId || receipt?.viewerId !== user.id || !['blocked','sending','accepted','retryable','failed'].includes(receipt.state)) throw new ListingApiError('Mail outcome not confirmed. Refresh status.',503)
    const after = await status()
    return res.status(200).json({...after, transportCode: receipt.state === 'blocked' && receipt.code === 'test_sender_recipient_restricted' ? receipt.code : null})
  } catch(error) { return res.status(error instanceof ListingApiError ? error.status : 503).json({error:error instanceof ListingApiError ? error.message : 'Mail outcome not confirmed. Refresh status before retrying.'}) }
}
