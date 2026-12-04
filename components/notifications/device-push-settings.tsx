import { useEffect, useRef, useState } from 'react'
import SquishSwitch from '@/components/react-bits/squish-switch'
import { marketplaceRequest } from '@/lib/listings-api'
import { validPushPublicKey, validPushSubscription } from '@/supabase/functions/_shared/uu-web-push-contract.mjs'
import styles from './notification-settings.module.css'

function base64Bytes(value: string) {
  const decoded = atob(value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4))
  const bytes = new Uint8Array(new ArrayBuffer(decoded.length))
  for (let i = 0; i < decoded.length; i++) bytes[i] = decoded.charCodeAt(i)
  return bytes
}
function deviceRequest(owner: string, action: string, subscription: unknown) {
  return marketplaceRequest<{ enabled: boolean }>('/api/web-push', 'POST', { action, expectedUser: owner, subscription })
}
export function DevicePushSettings({ owner }: { owner: string }) {
  const [state, setState] = useState({ enabled: false, ready: false, reset: false, message: 'Checking device support…' })
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const current = useRef(false)
  const busy = useRef(false)
  const context = useRef<{ registration: ServiceWorkerRegistration; publicKey: string | null; subscription: PushSubscription | null } | null>(null)
  const version = useRef(0)
  const refresh = useRef<() => Promise<void>>(async () => {})
  useEffect(() => {
    current.current = true
    const check = async () => {
      const request = ++version.current
      const active = () => current.current && version.current === request && !busy.current
      if (!window.isSecureContext || !('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
        if (active()) setState({ enabled: false, ready: false, reset: false, message: 'This browser does not support Web Push. On iPhone or iPad, install UU on the Home Screen first.' })
        return
      }
      try {
        const registration = await navigator.serviceWorker.getRegistration('/')
        if (!registration?.active) { if (active()) setState({ enabled: false, ready: false, reset: false, message: 'An active UU service worker is required.' }); return }
        const { publicKey } = await marketplaceRequest<{ publicKey: string | null }>('/api/web-push', 'GET')
        const sub = await registration.pushManager.getSubscription()
        const result = sub ? await deviceRequest(owner, 'status', { endpoint: sub.endpoint }) : { enabled: false }
        if (!active()) return
        const key = validPushPublicKey(publicKey) ? publicKey : null
        context.current = { registration, publicKey: key, subscription: sub }
        const reset = Boolean(sub && !result.enabled)
        setState({ enabled: result.enabled, ready: result.enabled || Boolean(key && !reset && Notification.permission !== 'denied'), reset, message: reset ? 'This browser has a subscription from another session or an incomplete registration. Reset it before enabling Push.' : Notification.permission === 'denied' ? 'Permission is blocked. Change it in browser settings.' : !key ? 'Push delivery is not configured.' : 'Receive private, generic notifications on this device, including when UU is closed.' })
      } catch {
        if (active()) { context.current = null; setState({ enabled: false, ready: false, reset: false, message: 'Unable to check this device.' }); setError('Please retry.') }
      }
    }
    refresh.current = check
    void check()
    const focus = () => { if (!busy.current) void check() }
    window.addEventListener('focus', focus)
    const end = () => { current.current = false; version.current++; context.current = null; setState({ enabled: false, ready: false, reset: false, message: 'Sign in to manage this device.' }) }
    window.addEventListener('marketplace-session-signout-confirmed', end)
    const storage = (event: StorageEvent) => { if (event.key === 'marketplace-session-signout-confirmed') end() }
    window.addEventListener('storage', storage)
    return () => { current.current = false; version.current++; window.removeEventListener('focus', focus); window.removeEventListener('marketplace-session-signout-confirmed', end); window.removeEventListener('storage', storage) }
  }, [owner])
  async function toggle(enable: boolean) {
    const ctx = context.current
    if (!ctx || !current.current || busy.current || !state.ready) return
    busy.current = true; version.current++; setPending(true); setError('')
    try {
      if (enable) {
        if (!ctx.publicKey || ctx.subscription) throw new Error('Refresh this device before subscribing.')
        // Initiate subscribe directly inside the switch's user gesture, before any await.
        const subscribing = ctx.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64Bytes(ctx.publicKey) })
        const sub = await subscribing
        if (!current.current) { await sub.unsubscribe(); return }
        const raw = sub.toJSON()
        const subscription = { endpoint: sub.endpoint, p256dh: raw.keys?.p256dh, auth: raw.keys?.auth }
        if (!validPushSubscription(subscription)) throw new Error('This browser push service is not supported.')
        const result = await deviceRequest(owner, 'enable', subscription)
        if (!result.enabled) throw new Error('Device registration was not confirmed.')
      } else {
        const sub = ctx.subscription
        if (!sub) throw new Error('Refresh this device before disabling Push.')
        const result = await deviceRequest(owner, 'disable', { endpoint: sub.endpoint })
        if (result.enabled) throw new Error('Device removal was not confirmed.')
        if (!current.current) return
        if (!await sub.unsubscribe()) throw new Error('Server delivery is disabled. Reset the browser subscription to finish.')
      }
    } catch (e) { if (current.current) setError(e instanceof Error ? e.message : 'Unable to update Push. Please retry.') }
    finally { busy.current = false; if (current.current) { await refresh.current(); if (current.current) setPending(false) } }
  }
  async function reset() {
    const ctx = context.current
    if (!ctx?.subscription || !state.reset || busy.current || !current.current) return
    busy.current = true; version.current++; setPending(true); setError('')
    try {
      // Never transfer a subscription from another session to this account.
      const fresh = await deviceRequest(owner, 'status', { endpoint: ctx.subscription.endpoint })
      if (!current.current) return
      if (fresh.enabled) throw new Error('This subscription is already registered. Refresh the settings.')
      if (!await ctx.subscription.unsubscribe()) throw new Error('Unable to reset this browser subscription.')
    } catch (e) { if (current.current) setError(e instanceof Error ? e.message : 'Unable to reset this device.') }
    finally { busy.current = false; if (current.current) { await refresh.current(); if (current.current) setPending(false) } }
  }
  return <div className={styles.row} aria-busy={pending}>
    <div><p className={styles.label}>Push notifications</p><p className={styles.description}>{state.message}</p>{error && <p role="alert">{error} <button type="button" disabled={pending} onClick={() => { setError(''); void refresh.current() }}>Retry check</button></p>}</div>
    {state.reset ? <button type="button" disabled={pending} onClick={() => { void reset() }}>Reset device</button> : <SquishSwitch checked={state.enabled} disabled={pending || !state.ready} ariaLabel="Push notifications on this device" width={56} height={30} radius={15} trackOnColor="#7C3AED" thumbColor="#737078" thumbOnColor="#f5f5f5" onChange={(value) => { void toggle(value) }} />}
  </div>
}
