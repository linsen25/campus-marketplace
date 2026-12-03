// Offline, no real Stripe or database calls. Compile actual service and route.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const read = path => fs.readFileSync(path, 'utf8')
function load(path, mocks) {
  const m = { exports: {} }
  new Function('require','module','exports',ts.transpileModule(read(path), {compilerOptions:{module:1,target:7}}).outputText)(
    n => Object.prototype.hasOwnProperty.call(mocks,n) ? mocks[n] : n === 'crypto' ? require(n) : (()=>{throw Error('Unexpected dependency: '+n)})(),m,m.exports)
  return m.exports
}
class ListingApiError extends Error { constructor(message,status=400){ super(message); this.status=status } }
const config={platform:'platform-fixture',publishableKey:'fixture-public',origin:'http://localhost:3000'}
let binding={id:'binding-fixture', user_id:'seller-fixture', kind:'payout_account', platform:config.platform,owner_ref:'acct_fixture', status:'needs_attention', lease:null}
let account={id:binding.owner_ref,livemode:false,metadata:{uu_binding:binding.id},configuration:{recipient:{capabilities:{stripe_balance:{stripe_transfers:{status:'active'},payouts:{status:'active'}}}}},requirements:{summary:{}}}
let bank={payouts_enabled:true,external_accounts:{data:[{id:'bank_fixture',object:'bank_account',currency:'cad',default_for_currency:true,status:'verified',last4:'1234'}]},requirements:{pending_verification:[],currently_due:[],past_due:[]}}
let sessions=0, release=0, wrongSession=false, liveSession=false, busyClaims=0, claimAttempts=0
let createParams=null, profileUpdates=0, cardRetrievals=0, prepareCalls=0
const stripe={v2:{core:{accounts:{retrieve:async id=>{assert.equal(id,binding.owner_ref);return account},create:async (params,options)=>{createParams=params;assert.ok(options.idempotencyKey);return account},update:async (id,params)=>{assert.equal(id,binding.owner_ref);assert.equal(params.defaults.profile.product_description,'fixture description');profileUpdates++;return account}},accountLinks:{create:async p=>{assert.equal(p.account,binding.owner_ref);return {account:p.account,livemode:false,url:'https://connect.stripe.com/setup/fixture'}}}}},accounts:{retrieve:async id=>{assert.equal(id,binding.owner_ref);return bank}},accountSessions:{create:async p=>{
 assert.equal(p.account,binding.owner_ref);assert.deepEqual(p.components,{account_onboarding:{enabled:true,features:{external_account_collection:true}},account_management:{enabled:true,features:{external_account_collection:true}}});sessions++;return {account:wrongSession?'other':p.account,livemode:liveSession,client_secret:'fixture-session-'+sessions}
}}}
stripe.setupIntents={retrieve:async id=>{cardRetrievals++;assert.equal(id,'seti_fixture');return {id,client_secret:'fixture-card-secret',livemode:false,customer:binding.owner_ref,metadata:{uu_binding:binding.id}}}}
const service=load('lib/server/stripe-setup.ts',{
 '@/lib/listing-validation':{ListingApiError},
 '@/lib/server/financial-capabilities-service':{createTrustedFinancialClient:()=>({auth:{admin:{getUserById:async id=>{assert.equal(id,binding.user_id);return {data:{user:{email:'fixture@example.com',email_confirmed_at:'fixture'}}}}}},rpc:async(n,p)=>{
 if(n==='marketplace_stripe_capabilities')return {data:{paymentMethod:{status:'unset'},payoutAccount:{status:binding.status}}}
 assert.equal(n,'marketplace_stripe_binding');assert.equal(p.p_user,binding.user_id);assert.equal(p.p_platform,config.platform);assert.equal(p.p_kind,binding.kind)
 if(p.p_action==='claim'){claimAttempts++;if(busyClaims>0){busyClaims--;return {data:null}}binding.lease='lease-fixture'}
 else if(p.p_action==='release'){assert.equal(p.p_token,binding.lease);binding.lease=null;release++;return {data:null}}
 else if(p.p_action==='patch'){assert.equal(p.p_token,binding.lease);Object.assign(binding,p.p_value)}
 else if(p.p_action==='operation'){assert.equal(p.p_token,binding.lease);return {data:{id:'op-fixture',created_at:new Date().toISOString(),provider_ref:null}}}
 else if(p.p_action==='prepare_setup'){assert.equal(p.p_token,binding.lease);assert.equal(p.p_value.rotate,false);prepareCalls++;binding.setup_ref='seti_fixture'}
 else assert.equal(p.p_action,'read');return {data:{...binding}}
 }}),projectFinancialCapabilities:x=>x},
 '@/lib/server/stripe-environment':{stripeConfiguration:()=>config},
 '@/lib/server/stripe-order-reconciliation':{orderPaymentEventTypes:[]},
 '@/lib/server/stripe-order-refund':{orderRefundEventTypes:[]},
 '@/lib/server/stripe-runtime':{stripeRuntime:async()=>({config,stripe}),stripeClient:()=>stripe},
 '@/lib/server/stripe-seller-profile':{sellerOnboardingProfile:()=>{if(!createParams)throw Error('Existing account must not be prefilled');return {product_description:'fixture description'}}}
})
async function main(){
 let a=await service.startPayoutSession(binding.user_id),b=await service.startPayoutSession(binding.user_id)
 assert.deepEqual(Object.keys(a).sort(),['clientSecret','publishableKey']);assert.notEqual(a.clientSecret,b.clientSecret);assert.equal(sessions,2);assert.equal(release,2)
 account.metadata.uu_binding='wrong';await assert.rejects(service.startPayoutSession(binding.user_id),/ownership/);account.metadata.uu_binding=binding.id
 account.livemode=true;await assert.rejects(service.startPayoutSession(binding.user_id),/ownership/);account.livemode=false
 wrongSession=true;await assert.rejects(service.startPayoutSession(binding.user_id),/session scope/);wrongSession=false
 liveSession=true;await assert.rejects(service.startPayoutSession(binding.user_id),/session scope/);liveSession=false
 assert.equal(binding.lease,null)
 // Embedded authentication must tolerate a transient refused claim without
 // creating a session until the claim succeeds. Exhaustion still returns 409.
 busyClaims=2; const sessionStart=claimAttempts, createdBefore=sessions, releasedBefore=release;
 await service.startPayoutSession(binding.user_id);
 assert.equal(claimAttempts-sessionStart,3);assert.equal(sessions-createdBefore,1);assert.equal(release-releasedBefore,1);assert.equal(binding.lease,null);
 busyClaims=5; const exhaustedStart=claimAttempts, exhaustedSessions=sessions, exhaustedRelease=release;
 await assert.rejects(service.startPayoutSession(binding.user_id),e=>e.status===409);
 assert.equal(claimAttempts-exhaustedStart,5);assert.equal(sessions,exhaustedSessions);assert.equal(release,exhaustedRelease);assert.equal(binding.lease,null);
 const beforeClaims=claimAttempts; busyClaims=2;
 let result=await service.reconcileStripe(binding.user_id,['payout_account'],true);assert.equal(claimAttempts-beforeClaims,3);assert.equal(binding.lease,null);assert.equal(result.payoutStatus,'ready');assert.equal(result.capabilities.payoutAccount.status,'ready')
 busyClaims=1;const beforeDefault=claimAttempts;await assert.rejects(service.reconcileStripe(binding.user_id,['payout_account']),e=>e.status===409);assert.equal(claimAttempts-beforeDefault,1);
 busyClaims=5;const beforeExhausted=claimAttempts;await assert.rejects(service.reconcileStripe(binding.user_id,['payout_account'],true),e=>e.status===409);assert.equal(claimAttempts-beforeExhausted,5);assert.equal(binding.lease,null);
 bank.payouts_enabled=false;bank.requirements.pending_verification=['identity'];result=await service.reconcileStripe(binding.user_id,['payout_account']);assert.equal(result.payoutStatus,'under_review');assert.equal(result.capabilities.payoutAccount.status,'needs_attention')
 bank.requirements.currently_due=['identity'];result=await service.reconcileStripe(binding.user_id,['payout_account']);assert.equal(result.payoutStatus,'action_required')
 assert.deepEqual(await service.startPayoutSetup(binding.user_id,undefined,true),{url:'https://connect.stripe.com/setup/fixture'});assert.equal(binding.lease,null)
 let calls=0
 const handler=load('pages/api/stripe/[action].ts',{
 '@/lib/listing-validation':{ListingApiError},'@/lib/server/marketplace-auth':{requireSameOriginWrite:req=>{if(req.badOrigin)throw new ListingApiError('Forbidden',403)},requireMarketplaceUser:async c=>{if(c.req.noAuth)throw new ListingApiError('Sign in',401);return {id:binding.user_id}}},'@/lib/server/stripe-environment':{stripeConfiguration:()=>config},'@/lib/supabase/server':{createMarketplaceClient:x=>x},'@/lib/server/stripe-setup':{...service,startPayoutSession:async user=>{calls++;return service.startPayoutSession(user)}}}).default
 async function req(body,extra={}){const res={headers:{},setHeader(k,v){this.headers[k]=v},status(n){this.code=n;return this},json(x){this.body=x;return this}};await handler({query:{action:'payout-session'},method:'POST',body,...extra},res);assert.equal(res.headers['Cache-Control'],'private, no-store');return res}
 assert.equal((await req({expectedUserId:binding.user_id})).code,200);assert.equal(calls,1)
 for(const [body,extra,code] of [[{}, {},400],[{expectedUserId:'other'}, {},403],[{expectedUserId:binding.user_id,account:'other'}, {},400],[{expectedUserId:binding.user_id},{badOrigin:true},403],[{expectedUserId:binding.user_id},{noAuth:true},401],[{expectedUserId:binding.user_id},{method:'GET'},405]])assert.equal((await req(body,extra)).code,code)
 assert.equal(calls,1)
 // Fresh recipient defaults only. Existing accounts above never enter create/update.
 assert.equal(createParams,null);assert.equal(profileUpdates,0)
 binding.owner_ref=null;binding.refresh_hash=null;
 await service.startPayoutSession(binding.user_id)
 assert.deepEqual(createParams.identity,{country:'ca',entity_type:'individual'})
 assert.deepEqual(Object.keys(createParams.configuration),['recipient'])
 assert.equal(createParams.defaults.currency,'cad');assert.equal(profileUpdates,1)
 assert.equal(binding.owner_ref,account.id);assert.equal(binding.lease,null)
 // Buyer start retries a refused claim only; no provider work on exhaustion.
 binding.kind='payment_method';binding.owner_ref='cus_fixture';binding.setup_ref=null;
 busyClaims=2;const cardStart=claimAttempts,cardRelease=release;
 assert.equal((await service.startCardSetup(binding.user_id)).clientSecret,'fixture-card-secret');
 assert.equal(claimAttempts-cardStart,3);assert.equal(prepareCalls,1);assert.equal(cardRetrievals,1);assert.equal(release-cardRelease,1);
 busyClaims=5;const failedCardStart=claimAttempts,failedCardRelease=release;
 await assert.rejects(service.startCardSetup(binding.user_id),e=>e.status===409);
 assert.equal(claimAttempts-failedCardStart,5);assert.equal(prepareCalls,1);assert.equal(cardRetrievals,1);assert.equal(release,failedCardRelease);assert.equal(binding.lease,null);
 console.log('PASS: new individual recipient default; card claim retry and exhaustion; no real provider calls')
 console.log('PASS: embedded session scope, reuse, minimal permissions, live/foreign rejection, ready/review/action status, hosted fallback and API authorization (offline mocks)')
}
main().catch(e=>{console.error(e);process.exitCode=1})
