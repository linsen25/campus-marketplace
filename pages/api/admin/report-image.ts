import type { NextApiRequest, NextApiResponse } from 'next'
import { createHash } from 'node:crypto'
import { ListingApiError } from '@/lib/listing-validation'
import { requireAdminUser, requireSameOriginWrite } from '@/lib/server/admin-auth'
import { createAdminClient } from '@/lib/supabase/server'
import { reportUuid } from '@/lib/shop-report'
import { captureReportImage, evidenceMime } from '@/lib/server/report-image-evidence'

export default async function handler(req:NextApiRequest,res:NextApiResponse) {
  res.setHeader('Cache-Control','private, no-store, max-age=0')
  res.setHeader('X-Robots-Tag','noindex, nofollow')
  res.setHeader('X-Content-Type-Options','nosniff')
  if(req.method!=='GET'&&req.method!=='POST'){res.setHeader('Allow','GET, POST');return res.status(405).json({error:'Method not allowed.'})}
  try {
    const {reportId,image}=req.query
    if(!reportUuid(reportId)||Object.keys(req.query).some(k=>!['reportId','image'].includes(k))||(image!==undefined&&image!=='1')||(req.method==='POST'&&image!==undefined)) throw new ListingApiError('Invalid evidence request.')
    if(req.method==='POST') requireSameOriginWrite(req)
    const client=createAdminClient({req,res}),user=await requireAdminUser(client)
    const lookup=async(include:boolean)=>{
      const result=await client.rpc('marketplace_admin_report_image',{p_report_id:reportId,p_include_image:include})
      if(result.error) throw new ListingApiError('Evidence unavailable.',result.error.code==='42501'?403:503)
      const data=result.data
      if(!data||data.viewerId!==user.id||data.reportId!==reportId||!['none','legacy','pending','saved','unavailable'].includes(data.state)) throw new ListingApiError('Invalid evidence response.',503)
      return data
    }
    let data=await lookup(image==='1')
    if(req.method==='POST'&&data.state==='pending') {
      await captureReportImage(reportId,user.id)
      data=await lookup(false)
    }
    if(image==='1') {
      if(data.state!=='saved') throw new ListingApiError('Saved evidence not found.',404)
      if(typeof data.base64!=='string'||data.base64.length>4250000||typeof data.sha256!=='string') throw new ListingApiError('Evidence unavailable.',503)
      const bytes=Buffer.from(data.base64,'base64')
      if(!evidenceMime(bytes)||evidenceMime(bytes)!==data.mime||createHash('sha256').update(bytes).digest('hex')!==data.sha256) throw new ListingApiError('Evidence integrity check failed.',503)
      res.setHeader('Content-Type',data.mime)
      return res.status(200).send(bytes)
    }
    return res.status(200).json({reportId,viewerId:user.id,state:data.state,savedAt:data.savedAt??null,sha256:data.sha256??null})
  } catch(error) {return res.status(error instanceof ListingApiError?error.status:503).json({error:error instanceof ListingApiError?error.message:'Evidence unavailable. Retry capture.'})}
}
