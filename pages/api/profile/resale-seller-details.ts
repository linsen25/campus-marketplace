import type { NextApiRequest, NextApiResponse } from 'next'
import { createMarketplaceClient } from '@/lib/supabase/server'
import { requireMarketplaceUser, requireSameOriginWrite } from '@/lib/server/marketplace-auth'
import { ListingApiError } from '@/lib/listing-validation'
import { parseResaleSellerEdit, parseResaleSellerText } from '@/lib/resale-seller-details'
import { preparePublicTextSafety } from '@/lib/server/content-safety-review-write'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (req.method !== 'GET' && req.method !== 'PUT') {
    res.setHeader('Allow', 'GET, PUT')
    return res.status(405).json({ error: 'Method not allowed.' })
  }
  try {
    if (req.method === 'PUT') requireSameOriginWrite(req)
    const client = createMarketplaceClient({ req, res })
    const user = await requireMarketplaceUser(client)
    if (req.query.owner !== user.id) throw new ListingApiError('Your account changed. Reopen the page and retry.', 403)
    if (req.method === 'GET') {
      const { data, error } = await client.from('resale_seller_profiles').select('about,story').eq('user_id', user.id).maybeSingle()
      if (error) throw new ListingApiError('Unable to load your seller introduction. Please retry.', 503)
      return res.status(200).json(data ? parseResaleSellerText(data) : { about: '', story: '' })
    }
    let edit
    try { edit = parseResaleSellerEdit(req.body) }
    catch (error) { throw new ListingApiError(error instanceof Error ? error.message : 'Invalid seller introduction.') }
    const current = await client.from('resale_seller_profiles').select('about,story').eq('user_id', user.id).maybeSingle()
    if (current.error) throw new ListingApiError('Unable to load your seller introduction. Please retry.', 503)
    const next = { about: current.data?.about ?? '', story: current.data?.story ?? '', [edit.field]: edit.value }
    if (`${next.about}\n${next.story}`.trim()) await preparePublicTextSafety(client, user.id, [{ surface: 'profile_text', subjectKey: `${user.id.toLowerCase()}:resale-seller-profile`, text: `${next.about}\n${next.story}` }])
    // Only the edited field is sent. The omitted column keeps its default on INSERT
    // and is not overwritten by a concurrent edit to the other field on UPDATE.
    const { data, error } = await client.from('resale_seller_profiles')
      .upsert({ user_id: user.id, [edit.field]: edit.value }, { onConflict: 'user_id', defaultToNull: false })
      .select('about,story').single()
    if (error || !data) throw new ListingApiError('Unable to save your seller introduction. Please retry.', 503)
    return res.status(200).json(parseResaleSellerText(data))
  } catch (error) {
    return res.status(error instanceof ListingApiError ? error.status : 500).json({ error: error instanceof ListingApiError ? error.message : 'Unable to complete seller introduction request.' })
  }
}
