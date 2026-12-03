import type { NextApiRequest, NextApiResponse } from 'next'

import { getPublicSeller } from '@/lib/server/public-seller'
import { publicSellerIdentifierPattern } from '@/lib/public-seller'

/** Market reads the same public seller projection as the standalone route. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'Method not allowed.' })
  }
  const { id, page: rawPage } = req.query
  const page = rawPage === undefined ? 1 : typeof rawPage === 'string' ? Number(rawPage) : NaN
  if (typeof id !== 'string' || !publicSellerIdentifierPattern.test(id) || !Number.isSafeInteger(page) || page < 1 || page > 1000)
    return res.status(400).json({ error: 'Invalid seller or page.' })
  try {
    const seller = await getPublicSeller(id, page, 15, true)
    return seller
      ? res.status(200).json(seller)
      : res.status(404).json({ error: 'Seller not found.' })
  } catch {
    return res.status(503).json({ error: 'Seller details unavailable. Please try again.' })
  }
}
