import type { NextApiRequest, NextApiResponse } from 'next'
import { requireMarketplaceUser } from '@/lib/server/marketplace-auth'
import { createMarketplaceClient } from '@/lib/supabase/server'
import { ListingApiError } from '@/lib/listing-validation'

import {
  avatarUuid,
  profileAvatarProjection,
  profileAvatarRules,
} from '@/lib/profile-avatar'
import { avatarRepository } from '@/lib/server/profile-avatar-repository'

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (req.method !== 'GET') return res.status(405).end()
  const { id, v } = req.query
  if (
    Object.keys(req.query).some((key) => !['id', 'v'].includes(key)) ||
    typeof id !== 'string' ||
    !avatarUuid.test(id) ||
    typeof v !== 'string' ||
    !avatarUuid.test(v)
  )
    return res.status(404).end()
  try {
    const client = createMarketplaceClient({ req, res })
    await requireMarketplaceUser(client)
    const repository = avatarRepository()
    const profile = await client
      .from('profiles')
      .select('avatar_path')
      .eq('id', id.toLowerCase())
      .maybeSingle()
    if (profile.error) return res.status(503).end()
    if (
      !profile.data ||
      profileAvatarProjection(id, profile.data.avatar_path).avatarVersion !==
        v.toLowerCase()
    )
      return res.status(404).end()
    const object = await repository.storage.download(profile.data.avatar_path)
    if (object.error || !object.data) return res.status(404).end()
    if (object.data.size < 1 || object.data.size > profileAvatarRules.maxBytes)
      return res.status(503).end()
    // Recheck after Storage I/O so a replacement cannot authorize an old path.
    const current = await client
      .from('profiles')
      .select('avatar_path')
      .eq('id', id.toLowerCase())
      .maybeSingle()
    if (current.error) return res.status(503).end()
    if (current.data?.avatar_path !== profile.data.avatar_path)
      return res.status(404).end()
    res.setHeader('Content-Type', 'image/webp')
    return res.status(200).send(Buffer.from(await object.data.arrayBuffer()))
  } catch (error) {
    if (error instanceof ListingApiError && [401, 403].includes(error.status))
      return res.status(error.status).end()
    return res.status(503).end()
  }
}
