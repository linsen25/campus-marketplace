import type { NextApiRequest, NextApiResponse } from 'next'
import { ListingApiError } from '@/lib/listing-validation'
import { requireAdminUser, requireSameOriginWrite } from '@/lib/server/admin-auth'
import { createAdminClient } from '@/lib/supabase/server'
import { configuredUuProjectRef, marketplaceTestUrl } from '@/lib/marketplace-test-environment'
import { object, validPayload, validReceipt, readActions, writeActions, validMessage } from '@/lib/admin-customer-communications'
export const config={api:{bodyParser:{sizeLimit:'16kb'}}}
export default async function handler(req:NextApiRequest,res:NextApiResponse) {
  res.setHeader('Cache-Control','private, no-store, max-age=0');res.setHeader('X-Robots-Tag','noindex, nofollow')
  if(req.method!=='GET'&&req.method!=='POST'){res.setHeader('Allow','GET, POST');return res.status(405).json({error:'Method not allowed.'})}
  try {
    const ref=configuredUuProjectRef();if(!ref)throw new ListingApiError('UU configuration required.',503)
    const client=createAdminClient({req,res}),user=await requireAdminUser(client)
    const read=req.method==='GET';let action:unknown,payload:unknown
    if(read){action=req.query.action;const q={...req.query};delete q.action;payload=q
      if(action==='sent'||action==='logs')payload={...q,at:q.at??null,id:q.id??null}
      if(typeof action!=='string'||!readActions.some(x=>x===action))throw new ListingApiError('Invalid read request.')
    }else{
      requireSameOriginWrite(req)
      if(Object.keys(req.query).length||!object(req.body)||Object.keys(req.body).length!==3||req.body.viewerId!==user.id)throw new ListingApiError('Invalid write request.')
      action=req.body.action;payload=req.body.payload
      if(typeof action!=='string'||!writeActions.some(x=>x===action))throw new ListingApiError('Invalid write request.')
    }
    if(typeof action!=='string'||!validPayload(action,payload)||!object(payload))throw new ListingApiError('Invalid communication request.')
    const rpc=async(name:string,value:Record<string,unknown>)=>{
      const result=await client.rpc('marketplace_admin_customer_communications',{p_action:name,p_payload:value})
      if(result.error){const code=result.error.code;throw new ListingApiError(code==='42501'?'Communication permission required.':code==='40001'||code==='23505'?'Record changed. Refresh and try again.':code==='23514'||code==='22P02'?'Communication rejected. Check input, recipient or sending limits.':'Communication service unavailable.',code==='42501'?403:code==='40001'||code==='23505'?409:code==='23514'||code==='22P02'?400:503)}
      if(!validReceipt(result.data,user.id,name))throw new ListingApiError('Invalid communication receipt.',503)
      return result.data
    }
    const dispatch=action==='dispatch'||action==='refresh_delivery'
    const receipt=await rpc(dispatch?'get':action,payload)
    if(!dispatch&&action!=='send')return res.status(200).json(receipt)
    if(!validMessage(receipt.data)||receipt.data.id!==payload.id)throw new ListingApiError('Message receipt mismatch.',503)
    if(receipt.access.role!=='administrator'||!receipt.access.platform)throw new ListingApiError('Administrator permission required.',403)
    const mode=action==='refresh_delivery'?'refresh':'send'
    const shouldSend=mode==='refresh'?receipt.data.emailState==='accepted':(action==='send'?receipt.data.emailState==='queued': ['queued','retryable','sending'].includes(receipt.data.emailState))
    if(!shouldSend)return res.status(200).json(dispatch?receipt:{...receipt,action:'get'})
    let transportError:string|undefined
    try {
      const {data,error}=await client.auth.getSession(),apiKey=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
      if(error||!data.session||data.session.user.id!==user.id||!apiKey)throw new Error('session')
      const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),40000)
      try {
        const response=await fetch(`${marketplaceTestUrl(ref)}/functions/v1/admin-customer-email`,{method:'POST',headers:{apikey:apiKey,Authorization:`Bearer ${data.session.access_token}`,'Content-Type':'application/json'},body:JSON.stringify({id:receipt.data.id,mode}),signal:controller.signal})
        const result=await response.json().catch(()=>null)
        if(!response.ok||!result||result.id!==receipt.data.id||result.viewerId!==user.id||result.mode!==mode)throw new Error('transport')
      }finally{clearTimeout(timer)}
    }catch{transportError='Mail transport or status check unavailable. Record saved; refresh before retrying.'}
    const after=await rpc('get',{id:receipt.data.id})
    return res.status(200).json({...after,...(transportError?{transportError}:{})})
  }catch(e){return res.status(e instanceof ListingApiError?e.status:503).json({error:e instanceof ListingApiError?e.message:'Outcome not confirmed. Check Sent before repeating the request.'})}
}
