import { timingSafeEqual } from 'crypto'

import type { NextApiRequest, NextApiResponse } from 'next'

import { drainShopBillingWebhookRetries } from '@/lib/server/shop-billing-retry-worker'

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  res.setHeader('Cache-Control', 'no-store')
  const expected = process.env.STRIPE_WORKER_SECRET || ''
  const actual =
    typeof req.headers.authorization === 'string'
      ? req.headers.authorization
      : ''
  const expectedBytes = Buffer.from(`Bearer ${expected}`)
  const actualBytes = Buffer.from(actual)
  const authorized =
    expected.length >= 32 &&
    actualBytes.length === expectedBytes.length &&
    timingSafeEqual(actualBytes, expectedBytes)
  if (req.method !== 'POST' || !authorized) return res.status(403).end()
  try {
    return res.status(200).json(await drainShopBillingWebhookRetries())
  } catch {
    return res
      .status(503)
      .json({ error: 'Shop Billing retry worker is unavailable.' })
  }
}
