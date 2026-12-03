import type { NextApiRequest, NextApiResponse } from 'next'
import { ListingApiError } from '@/lib/listing-validation'
import { requireAdminUser } from '@/lib/server/admin-auth'
import { createAdminClient } from '@/lib/supabase/server'
import { avatarRepository } from '@/lib/server/profile-avatar-repository'
import { reportUuid } from '@/lib/shop-report'

const objectPath = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[1-6]\.webp$/i
export default async function handler(req:NextApiRequest,res:NextApiResponse) {
  res.setHeader('Cache-Control','private, no-store, max-age=0')
  res.setHeader('X-Robots-Tag','noindex, nofollow')
  res.setHeader('X-Content-Type-Options','nosniff')
  if(req.method!=='GET'){res.setHeader('Allow','GET');return res.status(405).json({error:'Method not allowed.'})}
  try {
    const {reviewId,photoId,reportId}=req.query
    if(!reportUuid(reviewId)||!reportUuid(photoId)||(reportId!==undefined&&!reportUuid(reportId))) throw new ListingApiError('Invalid photo request.')
    const client=createAdminClient({req,res})
    await requireAdminUser(client)
    const lookup=await client.rpc('marketplace_admin_review_photo_path',{p_review_id:reviewId,p_photo_id:photoId,p_report_id:reportId??null})
    if(lookup.error) throw new ListingApiError('Review photo unavailable.',lookup.error.code==='42501'?403:503)
    if(typeof lookup.data!=='string'||!objectPath.test(lookup.data)) throw new ListingApiError('Review photo not found.',404)
    const file=await avatarRepository().client.storage.from('review-photos').download(lookup.data)
    if(file.error||!file.data) throw new ListingApiError('Review photo unavailable.',503)
    const bytes=Buffer.from(await file.data.arrayBuffer())
    if(bytes.length<12||bytes.length>3*1024*1024||bytes.toString('ascii',0,4)!=='RIFF'||bytes.toString('ascii',8,12)!=='WEBP') throw new ListingApiError('Review photo unavailable.',503)
    res.setHeader('Content-Type','image/webp')
    return res.status(200).send(bytes)
  } catch(error) {return res.status(error instanceof ListingApiError?error.status:503).json({error:error instanceof ListingApiError?error.message:'Review photo unavailable.'})}
}
