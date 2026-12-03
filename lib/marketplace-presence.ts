// Presence is an approximate aggregate, not an authentication or authorization signal.
export const presenceHeartbeatMs = 60_000
export const presenceRefreshMs = 30_000
export const presenceWindowSeconds = 150
export type PresenceSummary = { viewerId: string; asOf: string; activeUsers: number; windowSeconds: number }
export function validPresenceSummary(value: unknown, viewerId: string): value is PresenceSummary {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const v = value as Record<string, unknown>
  return Object.keys(v).length === 4 && v.viewerId === viewerId &&
    typeof v.asOf === 'string' && Number.isFinite(Date.parse(v.asOf)) &&
    typeof v.activeUsers === 'number' && Number.isSafeInteger(v.activeUsers) && v.activeUsers >= 0 &&
    v.windowSeconds === presenceWindowSeconds
}
