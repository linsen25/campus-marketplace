// Endpoint is a credential. Never include it or subscription keys in logs.
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const validPushId = (value) => typeof value === 'string' && uuid.test(value)
export function validPushEndpoint(value) {
  if (typeof value !== 'string' || value.length > 2048 || /[^\x21-\x7e]|[\\#]/.test(value)) return false
  try {
    const u = new URL(value)
    return u.href === value && u.protocol === 'https:' && !u.port && !u.username && !u.password && !u.hash &&
      (['fcm.googleapis.com','updates.push.services.mozilla.com','web.push.apple.com'].includes(u.hostname) ||
       /^(?:[a-z0-9-]+\.)+notify\.windows\.com$/.test(u.hostname) ||
       /^(?:[a-z0-9-]+\.)+push\.apple\.com$/.test(u.hostname)) &&
      /^https:\/\/[^/]+\/.+/.test(value)
  } catch { return false }
}
export const validPushPublicKey = (value) => typeof value === 'string' && /^B[A-Za-z0-9_-]{86}$/.test(value)
export const validPushAuth = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{22}$/.test(value)
export function validPushSubscription(value) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).sort().join(',') === 'auth,endpoint,p256dh' &&
    validPushEndpoint(value.endpoint) && validPushPublicKey(value.p256dh) && validPushAuth(value.auth)
}
