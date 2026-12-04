import { validPushId, validPushSubscription } from '../_shared/uu-web-push-contract.mjs'
export async function runPushBatch({rpc,send}) {
  const rows=await rpc('marketplace_claim_web_push',{p_limit:3})
  if(!Array.isArray(rows)||rows.length>3)throw new Error('Invalid claim')
  const counts={sent:0,retry:0,gone:0,permanent:0,skipped:0,stale:0}
  for(const row of rows){
    if(!validPushId(row?.id)||!validPushId(row?.lease))throw new Error('Invalid claim identity')
    let result='permanent'
    if(validPushSubscription(row.subscription)) {
      if(await rpc('marketplace_authorize_web_push',{p_id:row.id,p_lease:row.lease})!==true)result='skipped'
      else try {
        const status=await send(row.subscription,{v:1,deliveryId:row.id})
        if(!Number.isInteger(status)||status<100||status>599)throw new Error('Invalid transport status')
        result=status>=200&&status<300?'sent':status===404||status===410?'gone':status===429||status>=500?'retry':'permanent'
      }catch{result='retry'}
    }
    if(await rpc('marketplace_finish_web_push',{p_id:row.id,p_lease:row.lease,p_result:result})===true)counts[result]++
    else counts.stale++
  }
  return counts
}
