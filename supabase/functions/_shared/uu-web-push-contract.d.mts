export function validPushId(value: unknown): value is string
export function validPushEndpoint(value: unknown): value is string
export function validPushPublicKey(value: unknown): value is string
export function validPushAuth(value: unknown): value is string
export type PushSubscriptionData = { endpoint: string; p256dh: string; auth: string }
export function validPushSubscription(value: unknown): value is PushSubscriptionData
