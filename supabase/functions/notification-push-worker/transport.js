// Deno resolves this exact npm version. No provider credentials or response bodies are logged.
import webpush from 'npm:web-push@3.6.7'
import { validPushSubscription } from '../_shared/uu-web-push-contract.mjs'
export function createPushSender(vapidDetails) {
  return async (subscription,payload)=>{
    if(!validPushSubscription(subscription))throw new Error('Unsupported endpoint')
    const request=webpush.generateRequestDetails({endpoint:subscription.endpoint,keys:{p256dh:subscription.p256dh,auth:subscription.auth}},JSON.stringify(payload),{vapidDetails,TTL:300,urgency:'normal',topic:payload.deliveryId.replace(/-/g,'')})
    if(request.endpoint!==subscription.endpoint || request.method!=='POST')throw new Error('Unexpected transport request')
    const headers=new Headers(request.headers);headers.delete('Content-Length')
    const response=await fetch(request.endpoint,{method:'POST',headers,body:request.body,redirect:'error',signal:AbortSignal.timeout(10000)})
    const status=response.status;await response.body?.cancel().catch(()=>{})
    return status
  }
}
