import type { NextApiRequest, NextApiResponse } from 'next'
import { ListingApiError } from '@/lib/listing-validation'
import { requireAdminUser } from '@/lib/server/admin-auth'
import { createAdminClient } from '@/lib/supabase/server'
import { reportUuid } from '@/lib/shop-report'
export default async function handler(req: NextApiRequest,res: NextApiResponse) {
 res.setHeader('Cache-Control','private, no-store, max-age=0')
 res.setHeader('X-Robots-Tag','noindex, nofollow')
 if(req.method!=='GET'){res.setHeader('Allow','GET');return res.status(405).json({error:'Method not allowed.'})}
 try {
  const client=createAdminClient({req,res}),user=await requireAdminUser(client)
  const {kind,search='',at=null,id=null,reportId}=req.query
  if(Object.keys(req.query).some(k=>!['kind','search','at','id','reportId'].includes(k)))throw new ListingApiError('Invalid directory request.')
  let result
  if(reportId!==undefined){
   if(!reportUuid(reportId)||Object.keys(req.query).length!==1)throw new ListingApiError('Invalid report request.')
   result=await client.rpc('marketplace_admin_report_target',{p_report_id:reportId})
  }else{
   if(!['listings','shops','users'].some(k=>k===kind)||typeof search!=='string'||search.length>100||(at===null)!==(id===null)||(at!==null&&(typeof at!=='string'||at.length>45||!/^\d{4}-\d{2}-\d{2}T/.test(at)||!Number.isFinite(Date.parse(at))||!reportUuid(id))))throw new ListingApiError('Invalid directory request.')
   result=await client.rpc('marketplace_admin_directory',{p_kind:kind,p_search:search,p_limit:25,p_cursor_at:at,p_cursor_id:id})
  }
  if(result.error){if(result.error.code==='42501')throw new ListingApiError('Admin permission required.',403);if(result.error.code==='23514')throw new ListingApiError('Invalid directory request.');throw new ListingApiError('Directory unavailable. Please retry.',503)}
  const d=result.data
  if(!d||d.access?.viewerId!==user.id||d.access.platform!==true)throw new ListingApiError('Invalid admin response.',503)
  if(reportId!==undefined){if(d.access.reports!==true||d.reportId!==reportId||!reportUuid(d.targetId)||!['product','shop','seller'].includes(d.targetKind)||(d.detail!==null&&(!d.detail||d.detail.id!==d.targetId)))throw new ListingApiError('Invalid report response.',503)}
  else if(d.kind!==kind||!Array.isArray(d.rows)||d.rows.length>25||d.rows.some((r: {id?:unknown;moderationStatus?:unknown}|null)=>!r||!reportUuid(r.id)||(r.moderationStatus!==undefined&&r.moderationStatus!=='active'&&r.moderationStatus!==(kind==='listings'?'removed':kind==='shops'?'paused':'restricted')))||(d.next!==null&&(!reportUuid(d.next?.id)||typeof d.next?.at!=='string')))throw new ListingApiError('Invalid directory response.',503)
  return res.status(200).json(d)
 }catch(e){return res.status(e instanceof ListingApiError?e.status:500).json({error:e instanceof ListingApiError?e.message:'Unable to load directory.'})}
}
