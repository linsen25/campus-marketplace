import type { NextApiRequest, NextApiResponse } from 'next'
import { ListingApiError } from '@/lib/listing-validation'
import { notificationUiTarget } from '@/lib/notification-navigation'
import { validPushEndpoint, validPushId, validPushPublicKey, validPushSubscription } from '@/supabase/functions/_shared/uu-web-push-contract.mjs'
import { requireFinancialEnvironment } from '@/lib/server/financial-capabilities-service'
import { requireMarketplaceUser, requireSameOriginWrite } from '@/lib/server/marketplace-auth'
import { createMarketplaceClient } from '@/lib/supabase/server'

export const config = { api: { bodyParser: { sizeLimit: '4kb' } } }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0')
  if (!['GET', 'POST'].includes(req.method || '')) return res.status(405).json({ error: 'Method not allowed.' })
  try {
    requireFinancialEnvironment()
    if (Object.keys(req.query).length) throw new ListingApiError('Invalid request.')
    const client = createMarketplaceClient({ req, res })
    const user = await requireMarketplaceUser(client)
    const publicKey = process.env.UU_WEB_PUSH_PUBLIC_KEY
    if (req.method === 'GET') return res.status(200).json({ publicKey: validPushPublicKey(publicKey) ? publicKey : null })
    requireSameOriginWrite(req)
    const body = req.body
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ListingApiError('Invalid request.')
    if (body.action === 'resolve') {
      if (Object.keys(body).sort().join(',') !== 'action,deliveryId' || !validPushId(body.deliveryId)) throw new ListingApiError('Invalid notification.')
      const { data, error } = await client.rpc('marketplace_resolve_web_push', { p_id: body.deliveryId, p_expected_user: user.id })
      if (error) throw new ListingApiError('Notification unavailable.', error.code === '42501' ? 403 : 503)
      if (!data || typeof data.eventType !== 'string') return res.status(404).json({ error: 'Notification unavailable.' })
      return res.status(200).json({ target: notificationUiTarget(data.destination, data.eventType) || '/home' })
    }
    if (!['status','enable','disable'].includes(body.action) || Object.keys(body).sort().join(',') !== 'action,expectedUser,subscription' || body.expectedUser !== user.id)
      throw new ListingApiError('Account changed. Please reopen notification settings.',403)
    const sub = body.subscription
    if (body.action === 'enable') {
      if (!validPushPublicKey(publicKey)) throw new ListingApiError('Push delivery is not configured.',503)
      if (!validPushSubscription(sub)) throw new ListingApiError('Unsupported push subscription.')
    } else if (!sub || Object.keys(sub).join(',') !== 'endpoint' || !validPushEndpoint(sub.endpoint)) throw new ListingApiError('Unsupported push endpoint.')
    const { data, error } = await client.rpc('marketplace_web_push_device', { p_action: body.action, p_expected_user: user.id, p_subscription: sub })
    if (error || typeof data?.enabled !== 'boolean') throw new ListingApiError('Unable to update this device. Please retry.', error?.code === '23505' ? 409 : error?.code === '42501' ? 403 : error?.code === '23514' ? 400 : 503)
    return res.status(200).json({ enabled: data.enabled })
  } catch (error) {
    return res.status(error instanceof ListingApiError ? error.status : 500).json({ error: error instanceof ListingApiError ? error.message : 'Push notifications temporarily unavailable.' })
  }
}
