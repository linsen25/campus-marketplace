import { ListingApiError } from '@/lib/listing-validation'
import type { MarketplaceClient } from '@/lib/supabase/server'
import { reportUuid } from '@/lib/shop-report'
export { requireSameOriginWrite } from '@/lib/server/marketplace-auth'

export const adminRole = 'uu_admin_operator'
export function adminLoginEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const username = value.trim().toLowerCase()
  return /^[a-z0-9_]{3,32}$/.test(username) ? `${username}@admin.uu.invalid` : null
}
export async function requireAdminUser(client: MarketplaceClient) {
  const { data: { user }, error } = await client.auth.getUser()
  if (error || !user) {
    const status = error?.status
    if (status === 429 || (status !== undefined && status >= 500)) throw new ListingApiError('Admin authentication unavailable. Please retry.', 503)
    throw new ListingApiError('Administrator sign-in required.', 401)
  }
  if (user.role !== adminRole || !user.email_confirmed_at || !reportUuid(user.id) || !/^[a-z0-9_]{3,32}@admin\.uu\.invalid$/.test(user.email || ''))
    throw new ListingApiError('Administrator sign-in required.', 403)
  return user
}

// Login and SSR verify the live DB grant. Every individual RPC still verifies its own grant.
export async function verifyAdminAccess(client: MarketplaceClient) {
  const user = await requireAdminUser(client)
  const result = await client.rpc('marketplace_admin_overview')
  if (result.error) throw new ListingApiError(result.error.code === '42501' ? 'Admin permission required.' : 'Admin service unavailable. Please retry.', result.error.code === '42501' ? 403 : 503)
  const access = result.data?.access
  if (!access || access.viewerId !== user.id || !['administrator','auditor','report_moderator'].includes(access.role) || typeof access.reports !== 'boolean' || typeof access.audit !== 'boolean' || typeof access.platform !== 'boolean')
    throw new ListingApiError('Invalid administrator access receipt.', 503)
  return { actor: user.id, username: (user.email || '').split('@')[0] }
}
