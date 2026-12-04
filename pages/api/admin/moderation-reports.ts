import type { NextApiRequest, NextApiResponse } from 'next'
import { ListingApiError } from '@/lib/listing-validation'
import { reportUuid } from '@/lib/shop-report'
import { moderationTargetKind, validModerationDate, validModerationReportPage } from '@/lib/admin-moderation-directory'
import { requireAdminUser } from '@/lib/server/admin-auth'
import { createAdminClient } from '@/lib/supabase/server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0')
  res.setHeader('X-Robots-Tag', 'noindex, nofollow')
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({error: 'Method not allowed.'}) }
  try {
    const client = createAdminClient({req,res}), user = await requireAdminUser(client)
    const {targetKind, targetId, at = null, id = null} = req.query
    if (Object.keys(req.query).some(k => !['targetKind','targetId','at','id'].includes(k)) || !moderationTargetKind(targetKind) || !reportUuid(targetId) || (at === null) !== (id === null) || (at !== null && (!validModerationDate(at) || !reportUuid(id)))) throw new ListingApiError('Invalid moderation report request.')
    const result = await client.rpc('marketplace_admin_moderation_reports', {p_target_kind:targetKind,p_target_id:targetId,p_limit:25,p_cursor_at:at,p_cursor_id:id})
    if (result.error) throw new ListingApiError(result.error.code === '42501' ? 'Administrator and report permission required.' : result.error.code === '23514' ? 'Invalid or unavailable target.' : 'Moderation reports unavailable. Please retry.', result.error.code === '42501' ? 403 : result.error.code === '23514' ? 400 : 503)
    if (!validModerationReportPage(result.data,user.id,targetKind,targetId)) throw new ListingApiError('Invalid moderation report response.',503)
    return res.status(200).json(result.data)
  } catch (e) { return res.status(e instanceof ListingApiError ? e.status : 503).json({error:e instanceof ListingApiError ? e.message : 'Moderation reports unavailable.'}) }
}
