import type { AdminAccess } from '@/lib/admin-console'
export type GrowthDay = { date: string; users: number; listings: number; shops: number }
export type ModerationDay = { date: string; submitted: number; upheld: number; dismissed: number }
export type AdminMetrics = {
  access: AdminAccess; asOf: string;
  users: { newUsers: number; signedIn24h: number; verifiedUsers: number };
  membership: { trial: number; active: number; grace: number; inactive: number; autoRenew: number; cancelAtEnd: number; renewedUsers: number };
  growth: GrowthDay[]; moderation: ModerationDay[] | null;
}
const number = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const counts = (value: unknown, keys: string[]) => object(value) && Object.keys(value).length === keys.length && keys.every(k => number(value[k]))
function days(value: unknown, keys: string[]): boolean {
  if (!Array.isArray(value) || value.length !== 30) return false
  let previous = 0
  return value.every((day, i) => {
    if (!object(day) || typeof day.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day.date) || Object.keys(day).length !== keys.length+1 || !keys.every(k => number(day[k]))) return false
    const ms = Date.parse(day.date+'T00:00:00Z')
    if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0,10) !== day.date || (i>0 && ms-previous!==86400000)) return false
    previous=ms; return true
  })
}
export function validAdminMetrics(value: unknown, actor: string): value is AdminMetrics {
  if (!object(value) || !object(value.access) || value.access.viewerId!==actor || value.access.role!=='administrator' || value.access.platform!==true || typeof value.access.reports!=='boolean' || typeof value.access.audit!=='boolean') return false
  return typeof value.asOf==='string' && Number.isFinite(Date.parse(value.asOf)) && counts(value.users,['newUsers','signedIn24h','verifiedUsers']) && counts(value.membership,['trial','active','grace','inactive','autoRenew','cancelAtEnd','renewedUsers']) && days(value.growth,['users','listings','shops']) && (value.access.reports ? days(value.moderation,['submitted','upheld','dismissed']) : value.moderation===null)
}
