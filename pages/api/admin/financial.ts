import type { NextApiRequest, NextApiResponse } from 'next'
import { ListingApiError } from '@/lib/listing-validation'
import { requireAdminUser } from '@/lib/server/admin-auth'
import { createAdminClient } from '@/lib/supabase/server'
import { financialCursor, financialSearch, isFinancialView, validFinancialPage } from '@/lib/admin-financial'

export default async function handler(req: NextApiRequest,res: NextApiResponse) {
  res.setHeader('Cache-Control','private, no-store, max-age=0')
  res.setHeader('X-Robots-Tag','noindex, nofollow')
  if (req.method!=='GET') {res.setHeader('Allow','GET');return res.status(405).json({error:'Method not allowed.'})}
  try {
    const client=createAdminClient({req,res})
    const user=await requireAdminUser(client)
    const view=req.query.view??'overview',search=req.query.search??null,at=req.query.at??null,id=req.query.id??null
    if (Object.keys(req.query).some(k=>!['view','search','at','id'].includes(k))||!isFinancialView(view)||(search!==null&&!financialSearch(search))||(at===null)!==(id===null)||(at!==null&&!financialCursor(at,id))||(view==='overview'&&(search!==null||at!==null))) throw new ListingApiError('Invalid financial page request.')
    // Read-only while financial gates are off. Never construct a Stripe client or enable payments.
    const platform=process.env.STRIPE_PLATFORM_ACCOUNT_ID||''
    if (!/^acct_[A-Za-z0-9]{1,240}$/.test(platform)||!/^sk_test_[A-Za-z0-9]+$/.test(process.env.STRIPE_SECRET_KEY||'')||!/^pk_test_[A-Za-z0-9]+$/.test(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY||'')) throw new ListingApiError('Stripe TEST monitoring configuration unavailable.',503)
    const result=await client.rpc('marketplace_admin_financial',{p_platform:platform,p_view:view,p_search:search,p_cursor_at:at,p_cursor_id:id})
    if (result.error) throw new ListingApiError(result.error.code==='42501'?'Financial administrator permission required.':'Financial data unavailable. Please retry.',result.error.code==='42501'?403:503)
    if (!validFinancialPage(result.data,user.id,view)) throw new ListingApiError('Invalid financial data response.',503)
    return res.status(200).json(result.data)
  } catch(error) {
    return res.status(error instanceof ListingApiError?error.status:500).json({error:error instanceof ListingApiError?error.message:'Unable to load financial data.'})
  }
}
