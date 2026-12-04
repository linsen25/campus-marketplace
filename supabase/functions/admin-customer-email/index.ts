// Dedicated customer support transport; no order, finance, auth-template, or report writes.
declare const Deno:{env:{get:(name:string)=>string|undefined};serve:(handler:(request:Request)=>Promise<Response>)=>void}
const uu='https://uqhyjpjiznpgomuizfqe.supabase.co'
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
const providerRef=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(v)
const events=['sent','delivered','delivery_delayed','bounced','complained','failed','suppressed','opened','clicked','scheduled','canceled','queued']
const reply=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}})
async function bounded<T>(task:(signal:AbortSignal)=>Promise<T>):Promise<T>{const c=new AbortController(),t=setTimeout(()=>c.abort(),8000);try{return await task(c.signal)}finally{clearTimeout(t)}}
Deno.serve(async request=>{
  if(request.method!=='POST')return reply(405,{error:'Method not allowed.'})
  const anon=Deno.env.get('SUPABASE_ANON_KEY'),service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if(Deno.env.get('SUPABASE_URL')!==uu||!anon||!service)return reply(503,{error:'UU configuration required.'})
  try{
    const auth=request.headers.get('Authorization')||''
    if(!/^Bearer [^\s]{1,8192}$/.test(auth))return reply(401,{error:'Sign in required.'})
    const user=await bounded(async signal=>{const r=await fetch(`${uu}/auth/v1/user`,{headers:{apikey:anon,Authorization:auth},signal});return r.ok?await r.json():null})
    if(!user||!uuid(user.id)||user.role!=='uu_admin_operator'||!user.email_confirmed_at||typeof user.email!=='string'||!/^[a-z0-9_]{3,32}@admin\.uu\.invalid$/.test(user.email))return reply(403,{error:'Administrator required.'})
    const raw=await request.text();if(raw.length>2048)return reply(400,{error:'Invalid request.'})
    let body;try{body=JSON.parse(raw)}catch{return reply(400,{error:'Invalid request.'})}
    if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==2||!uuid(body.id)||!['send','refresh'].includes(body.mode))return reply(400,{error:'Invalid request.'})
    const {id,mode}=body
    const rpc=async(action:string,payload:unknown)=>bounded(async signal=>{const r=await fetch(`${uu}/rest/v1/rpc/marketplace_admin_customer_mail`,{method:'POST',headers:{apikey:service,Authorization:`Bearer ${service}`,'Content-Type':'application/json'},body:JSON.stringify({p_action:action,p_actor:user.id,p_id:id,p_payload:payload}),signal});if(!r.ok)throw new Error('Transport authorization or state failed');return await r.json()})
    const receipt=(state:string)=>reply(200,{id,mode,viewerId:user.id,state})
    if(mode==='refresh'){
      const key=Deno.env.get('COMMUNICATION_RESEND_READ_KEY')
      if(!key)return reply(503,{error:'Delivery status configuration required.'})
      const job=await rpc('lookup',{});if(job?.state!=='accepted'||!providerRef(job.providerId)||typeof job.observedAfter!=='string'||!Number.isFinite(Date.parse(job.observedAfter)))return reply(503,{error:'Provider receipt unavailable.'})
      const observed=await bounded(async signal=>{const r=await fetch(`https://api.resend.com/emails/${encodeURIComponent(job.providerId)}`,{headers:{Authorization:`Bearer ${key}`},signal});if(!r.ok)throw new Error('Provider lookup failed');return await r.json()})
      if(observed?.id!==job.providerId||!events.includes(observed?.last_event))return reply(503,{error:'Provider observation not confirmed.'})
      const result=await rpc('observe',{providerId:job.providerId,event:observed.last_event,observedAfter:job.observedAfter});if(result?.state!=='accepted')throw new Error('Observation not stored');return receipt('accepted')
    }
    // Explicit server-side enable; test-recipient-only by default, never redirects recipients.
    const key=Deno.env.get('RESEND_API_KEY'),from=Deno.env.get('COMMUNICATION_EMAIL_FROM')
    if(Deno.env.get('COMMUNICATION_EMAIL_ENABLED')!=='true'||!key||!from)return reply(503,{error:'Customer email sending is not enabled.'})
    const job=await rpc('claim',{from,testRecipient:Deno.env.get('RESEND_TEST_RECIPIENT')||null,testOnly:Deno.env.get('COMMUNICATION_EMAIL_ALLOW_VERIFIED_RECIPIENTS')!=='true'})
    if(job?.state!=='claimed'){
      if(!['queued','retryable','sending','accepted','failed','blocked','unknown','not_requested'].includes(job?.state))throw new Error('Invalid claim result')
      return receipt(job.state)
    }
    if(job.id!==id||!uuid(job.lease)||!job.envelope||typeof job.envelope.from!=='string'||!Array.isArray(job.envelope.to)||job.envelope.to.length!==1||typeof job.envelope.to[0]!=='string'||typeof job.envelope.subject!=='string'||typeof job.envelope.text!=='string')throw new Error('Invalid envelope')
    let providerId:string|null=null,code:string|null=null
    try{await bounded(async signal=>{
      const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json','Idempotency-Key':`uu-customer/${id}`},body:JSON.stringify(job.envelope),signal})
      if(r.ok){const data=await r.json();if(!providerRef(data?.id))throw new Error('Unknown acknowledgement');providerId=data.id}
      else code=r.status===429?'rate_limited':r.status===409||r.status>=500?'provider_unavailable':'provider_rejected'
    })}catch{code='timeout'}
    const result=await rpc('finish',{lease:job.lease,providerId,code})
    if(!['accepted','failed','retryable','unknown'].includes(result?.state))throw new Error('Unconfirmed mail result')
    return receipt(result.state)
  }catch{return reply(503,{error:'Mail outcome not confirmed. Refresh the recorded message.'})}
})
export {}
