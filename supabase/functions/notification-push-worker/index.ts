import { runPushBatch } from './worker.mjs'
import { createPushSender } from './transport.js'
import { validPushPublicKey } from '../_shared/uu-web-push-contract.mjs'
declare const Deno: { env: { get: (name:string)=>string|undefined }; serve: (handler:(request:Request)=>Promise<Response>)=>void }
const canonical='https://uqhyjpjiznpgomuizfqe.supabase.co'
const reply=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}})
async function equalSecret(a:string,b:string){
  const digest=async(s:string)=>new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)))
  const [left,right]=await Promise.all([digest(a),digest(b)])
  return left.reduce((diff,byte,i)=>diff|(byte^right[i]),0)===0
}
Deno.serve(async(request)=>{
  if(request.method!=='POST')return reply(405,{error:'Method not allowed.'})
  try {
    if(Deno.env.get('SUPABASE_URL')!==canonical)return reply(503,{error:'UU configuration required.'})
    const expected=Deno.env.get('UU_WEB_PUSH_WORKER_TOKEN')||''
    const token=request.headers.get('Authorization')?.match(/^Bearer (.{1,4096})$/)?.[1]
    if(expected.length<32 || !token || !await equalSecret(token,expected))return reply(401,{error:'Unauthorized.'})
    if (Number(request.headers.get('content-length') || 0)>128) return reply(400,{error:'Invalid request.'})
    const raw=await request.text()
    if(raw.length>128)return reply(400,{error:'Invalid request.'})
    if(raw.trim()!=='' && raw.trim()!=='{}')return reply(400,{error:'No client-selected delivery content allowed.'})
    const publicKey=Deno.env.get('UU_WEB_PUSH_PUBLIC_KEY')||''
    const privateKey=Deno.env.get('UU_WEB_PUSH_PRIVATE_KEY')||''
    const subject=Deno.env.get('UU_WEB_PUSH_SUBJECT')||''
    const key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||''
    if(!validPushPublicKey(publicKey)||! /^[A-Za-z0-9_-]{43}$/.test(privateKey)||! /^(mailto:[^\s@]+@[^\s@]+|https:\/\/[^\s]+)$/.test(subject)||!key)return reply(503,{error:'Push configuration required.'})
    const rpc=async(name:string,body:unknown)=>{
      const response=await fetch(`${canonical}/rest/v1/rpc/${name}`,{method:'POST',headers:{apikey:key,Authorization:`Bearer ${key}`,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(10000),redirect:'error'})
      if(!response.ok)throw new Error('Push database unavailable')
      return response.json()
    }
    return reply(200,await runPushBatch({rpc,send:createPushSender({publicKey,privateKey,subject})}))
  }catch{return reply(503,{error:'Push worker temporarily unavailable.'})}
})
