import { createContext, useContext } from 'react'
import { marketplaceRequest } from '@/lib/listings-api'
import type { AdminAccess } from '@/lib/admin-console'
import { validAdminMetrics } from '@/lib/admin-overview-metrics'

type Transport = typeof marketplaceRequest
const TTL = 30_000
const LIMIT = 40
const overviewPath = '/api/admin/console?view=overview'
export function adminAccessKey(access: AdminAccess) {
  return JSON.stringify([access.viewerId, access.role, access.reports, access.audit, access.platform])
}
function cacheable(path: string) {
  const [route, query = ''] = path.split('?')
  const params = new URLSearchParams(query)
  if (params.has('reportId') && route !== '/api/admin/audit') return false
  if (route === '/api/admin/console') return params.get('view') === 'overview' || params.get('view') === 'reports'
  return ['/api/admin/overview-metrics', '/api/admin/directory', '/api/admin/reviews', '/api/admin/audit'].includes(route)
}
function responseAccess(value: unknown, actor: string, path: string): AdminAccess {
  const data = value as { access?: AdminAccess; rows?: unknown; reports?: unknown; platform?: unknown; kind?: unknown } | null
  const access = data?.access
  if (!access || access.viewerId !== actor || !['administrator','auditor','report_moderator'].includes(access.role) || typeof access.reports !== 'boolean' || typeof access.platform !== 'boolean' || typeof access.audit !== 'boolean') throw new Error('Administrator access changed. Refresh the dashboard.')
  if (path === '/api/admin/overview-metrics') {
    if (!validAdminMetrics(value, actor)) throw new Error('Invalid dashboard metrics.')
  } else if (path === overviewPath) {
    if (!data || !('reports' in data) || !('platform' in data) || (access.reports ? !data.reports : data.reports !== null) || (access.platform ? !data.platform : data.platform !== null)) throw new Error('Invalid administrator overview.')
  } else {
    const [route, query = ''] = path.split('?')
    const params = new URLSearchParams(query)
    if (!Array.isArray(data?.rows)) throw new Error('Invalid administrator list.')
    if (route === '/api/admin/console' && !access.reports) throw new Error('Report access changed.')
    if (route === '/api/admin/directory' && (!access.platform || data?.kind !== params.get('kind'))) throw new Error('Directory access or target changed.')
    if (route === '/api/admin/reviews' && !(params.get('view') === 'audit' ? access.audit : access.platform)) throw new Error('Review access changed.')
    if (route === '/api/admin/audit' && !access.audit) throw new Error('Audit access changed.')
  }
  return access
}
export function createAdminReadCache(actor: string, transport: Transport = marketplaceRequest, now = Date.now) {
  const entries = new Map<string, { value: unknown; expires: number; scope: string }>()
  let generation = 0, scope = '', writes = 0
  function clear() { ++generation; entries.clear(); scope = '' }
  function peek<T>(path: string): T | undefined {
    if (!cacheable(path) || writes) return undefined
    const entry = entries.get(path)
    if (!entry) return undefined
    if (entry.expires <= now() || !scope || entry.scope !== scope) { entries.delete(path); return undefined }
    return entry.value as T
  }
  async function request<T>(path: string, method: string, input?: unknown, fresh = false): Promise<T> {
    if (method !== 'GET') {
      ++writes; clear()
      try { return await transport<T>(path, method, input) }
      finally { --writes; clear() }
    }
    if (!cacheable(path)) return transport<T>(path, method, input)
    if (!fresh) {
      const value = peek<T>(path)
      if (value !== undefined) return value
    }
    const serial = generation
    try {
      const value = await transport<T>(path, method, input)
      if (serial !== generation) throw new Error('Dashboard changed. Please retry.')
      const next = adminAccessKey(responseAccess(value, actor, path))
      if (scope && scope !== next) {
        clear()
        if (path !== overviewPath) throw new Error('Administrator permissions changed. Refresh the dashboard.')
      }
      scope = next
      if (!writes) {
        entries.delete(path)
        entries.set(path, { value, expires: now() + TTL, scope })
        while (entries.size > LIMIT) entries.delete(entries.keys().next().value!)
      }
      return value
    } catch (failure) {
      if (generation === serial) clear()
      throw failure
    }
  }
  return { clear, peek, request }
}
export const AdminReadCacheContext = createContext<ReturnType<typeof createAdminReadCache> | null>(null)
export function useAdminReadCache() {
  const cache = useContext(AdminReadCacheContext)
  if (!cache) throw new Error('Admin cache requires the authenticated console.')
  return cache
}
