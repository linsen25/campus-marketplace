import type { NextApiRequest, NextApiResponse } from 'next'

import { ListingApiError } from '@/lib/listing-validation'
import {
  requireAdminUser,
  requireSameOriginWrite,
} from '@/lib/server/admin-auth'
import { createAdminClient } from '@/lib/supabase/server'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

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
    if (req.method === 'GET') {
      const { state = 'pending', at = null, id = null } = req.query
      if (
        Object.keys(req.query).some((key) => !['state', 'at', 'id'].includes(key)) ||
        (state !== 'pending' && state !== 'all') ||
        (at === null) !== (id === null) ||
        (at !== null && (typeof at !== 'string' || !Number.isFinite(Date.parse(at)))) ||
        (id !== null && (typeof id !== 'string' || !uuid.test(id)))
      )
        throw new ListingApiError('Invalid content safety review request.')
      const { data, error } = await client.rpc(
        'marketplace_admin_content_safety_reviews',
        { p_state: state, p_limit: 25, p_cursor_at: at, p_cursor_id: id }
      )
      if (error) throw rpcError(error.code)
      if (!data || data.access?.viewerId !== user.id || !Array.isArray(data.rows))
        throw new ListingApiError('Invalid content safety review response.', 503)
      return res.status(200).json(data)
    }
    const body = req.body
    if (
      !body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).sort().join(',') !== 'actionId,decision,reason,reviewId,viewerId' ||
      body.viewerId !== user.id ||
      typeof body.reviewId !== 'string' || !uuid.test(body.reviewId) ||
      typeof body.actionId !== 'string' || !uuid.test(body.actionId) ||
      (body.decision !== 'approve' && body.decision !== 'reject') ||
      typeof body.reason !== 'string' || body.reason.trim().length < 1 || body.reason.trim().length > 1000
    )
      throw new ListingApiError('Invalid content safety decision.')
    const { data, error } = await client.rpc(
      'marketplace_admin_decide_content_safety_review',
      {
        p_review_id: body.reviewId,
        p_action_id: body.actionId,
        p_decision: body.decision,
        p_reason: body.reason.trim(),
      }
    )
    if (error) throw rpcError(error.code)
    if (!data || data.id !== body.reviewId || !['approved', 'rejected'].includes(data.state))
      throw new ListingApiError('Invalid content safety decision response.', 503)
    return res.status(200).json({ ...data, viewerId: user.id })
  } catch (error) {
    return res.status(error instanceof ListingApiError ? error.status : 503).json({
      error: error instanceof ListingApiError ? error.message : 'Content safety review unavailable. Please retry.',
    })
  }
}

function rpcError(code?: string) {
  if (code === '42501') return new ListingApiError('Administrator permission required.', 403)
  if (code === '23505' || code === '55P03' || code === '40001')
    return new ListingApiError('This review changed or is no longer pending. Refresh and try again.', 409)
  if (code === '23514') return new ListingApiError('Invalid content safety review request.')
  return new ListingApiError('Content safety review unavailable. Please retry.', 503)
}
