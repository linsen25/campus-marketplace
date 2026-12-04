import type { NextApiRequest, NextApiResponse } from 'next'
import { requireMarketplaceUser } from '@/lib/server/marketplace-auth'

import { ListingApiError } from '@/lib/listing-validation'
import { createMarketplaceClient } from '@/lib/supabase/server'
import type { ReviewSubjectType } from '@/types/review'

// Match the existing public review collection endpoint's subject validation.
const subjects: readonly ReviewSubjectType[] = [
  'resale_seller',
  'shop',
  'shop_product',
  'resale_product',
]
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0')
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'Method not allowed.' })
  }
  try {
    const { subjectType, subjectId } = req.query
    if (
      typeof subjectType !== 'string' ||
      !subjects.includes(subjectType as ReviewSubjectType) ||
      typeof subjectId !== 'string' ||
      !uuid.test(subjectId)
    )
      throw new ListingApiError('Invalid review subject.')
    const client = createMarketplaceClient({ req, res })
    await requireMarketplaceUser(client)
    const { data, error } = await client.rpc('marketplace_get_review_summary', {
      p_subject_type: subjectType,
      p_subject_id: subjectId,
    })
    if (
      error || !data || data.subjectType !== subjectType ||
      typeof data.subjectId !== 'string' ||
      data.subjectId.toLowerCase() !== subjectId.toLowerCase() ||
      !Number.isSafeInteger(data.reviewCount) || data.reviewCount < 0 ||
      (data.reviewCount === 0 ? data.averageRating !== null :
        typeof data.averageRating !== 'number' || !Number.isFinite(data.averageRating) ||
        data.averageRating < 0.5 || data.averageRating > 5)
    )
      throw new ListingApiError('Public review summary is unavailable.', 503)
    return res.status(200).json({
      subjectType: data.subjectType,
      subjectId: data.subjectId,
      reviewCount: data.reviewCount,
      averageRating: data.averageRating,
    })
  } catch (error) {
    return res.status(error instanceof ListingApiError ? error.status : 503).json({
      error: error instanceof ListingApiError ? error.message : 'Public review summary is unavailable.',
    })
  }
}
