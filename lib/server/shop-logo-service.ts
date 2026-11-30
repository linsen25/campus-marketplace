import { createHash } from 'crypto'

import type { NextApiRequest } from 'next'

import { decodeAvatar } from '@/lib/server/profile-avatar-service'
import { avatarDeadline, avatarRepository } from '@/lib/server/profile-avatar-repository'
import { ListingApiError } from '@/lib/listing-validation'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

async function readLogo(req: NextApiRequest) {
  const type = String(req.headers['content-type'] || '')
  const length = req.headers['content-length']
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(type))
    throw new ListingApiError('Choose a JPEG, PNG, or WebP image.', 400)
  if (length && (!/^\d+$/.test(String(length)) || Number(length) > 3145728))
    throw new ListingApiError('Each image must be at most 3 MB.', 413)
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += bytes.length
    if (size > 3145728) throw new ListingApiError('Each image must be at most 3 MB.', 413)
    chunks.push(bytes)
  }
  return decodeAvatar(Buffer.concat(chunks), type)
}

export async function saveShopLogo(owner: string, action: string, expected: string | null, req: NextApiRequest) {
  if (!uuid.test(action) || (expected !== null && !uuid.test(expected)))
    throw new ListingApiError('Invalid Shop Logo request.', 400)
  const image = await readLogo(req)
  const repository = avatarRepository(avatarDeadline(30000))
  const storage = repository.client.storage.from('shop-logos')
  const prepared = await repository.client.rpc('marketplace_prepare_shop_logo', {
    p_owner: owner, p_action: action, p_expected: expected,
    p_source_sha256: image.sourceHash, p_stored_sha256: image.storedHash, p_size: image.stored.length,
  })
  if (prepared.error) throw new ListingApiError('Unable to prepare Shop Logo. Please retry.', prepared.error.code === '42501' ? 403 : 503)
  if (prepared.data?.complete) return prepared.data.currentPath as string | null
  const path = `${owner}/${action}.webp`
  if (prepared.data?.path !== path) throw new ListingApiError('Unable to prepare Shop Logo.', 503)
  const uploaded = await storage.upload(path, image.stored, { contentType: 'image/webp', upsert: false, cacheControl: '0' })
  if (uploaded.error) {
    const previous = await storage.download(path)
    if (previous.error || !previous.data || hash(Buffer.from(await previous.data.arrayBuffer())) !== image.storedHash)
      throw new ListingApiError('Shop Logo upload failed. Please retry.', 503)
  }
  const committed = await repository.client.rpc('marketplace_commit_shop_logo', { p_owner: owner, p_action: action })
  if (committed.error) throw new ListingApiError('Unable to save Shop Logo. Please retry.', committed.error.code === '42501' ? 403 : 503)
  return committed.data as string
}
