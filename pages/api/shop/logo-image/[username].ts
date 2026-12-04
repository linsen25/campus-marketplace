import type { NextApiRequest, NextApiResponse } from 'next'
import { requireMarketplaceUser } from '@/lib/server/marketplace-auth'
import { createMarketplaceClient } from '@/lib/supabase/server'
import { ListingApiError } from '@/lib/listing-validation'

import { getPublicShop } from '@/lib/server/public-shop'
import {
  avatarDeadline,
  avatarRepository,
} from '@/lib/server/profile-avatar-repository'
import { validUsername } from '@/lib/auth-username'

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  res.setHeader('Cache-Control', 'no-store, max-age=0')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (req.method !== 'GET') return res.status(405).end()
  if (
    Object.keys(req.query).length !== 1 ||
    typeof req.query.username !== 'string' ||
    !validUsername(req.query.username)
  )
    return res.status(404).end()
  try {
    const client = createMarketplaceClient({ req, res })
    await requireMarketplaceUser(client)
    const publicShop = await getPublicShop(client, req.query.username, { pageSize: 1 })
    if (publicShop.state !== 'available') return res.status(404).end()
    const repo = avatarRepository(avatarDeadline(30000))
    const record = await repo.client
      .from('shops')
      .select('logo_path,owner_id')
      .eq('id', publicShop.shop.id)
      .maybeSingle()
    if (
      record.error ||
      !record.data?.logo_path ||
      record.data.owner_id !== publicShop.shop.sellerProfileId
    )
      return res.status(404).end()
    const path: string = record.data.logo_path
    if (
      !/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.webp$/i.test(path) ||
      !path.startsWith(`${record.data.owner_id}/`)
    )
      return res.status(404).end()
    const downloaded = await repo.client.storage
      .from('shop-logos')
      .download(path)
    if (downloaded.error || !downloaded.data) return res.status(404).end()
    const buffer = Buffer.from(await downloaded.data.arrayBuffer())
    if (!buffer.length || buffer.length > 3145728) return res.status(404).end()
    res.setHeader('Content-Type', 'image/webp')
    res.setHeader('Content-Length', String(buffer.length))
    return res.status(200).end(buffer)
  } catch (error) {
    if (error instanceof ListingApiError && [401, 403].includes(error.status))
      return res.status(error.status).end()
    return res.status(503).end()
  }
}
