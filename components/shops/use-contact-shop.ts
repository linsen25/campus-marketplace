import { useRouter } from 'next/router'
import { useEffect, useRef, useState } from 'react'

import { useAuthModal } from '@/components/auth/auth-modal'
import { findShopConversation } from '@/lib/messages-api'
import { useMarketplaceSession } from '@/components/listings/marketplace-session'

/** Starts a Shop-only thread. It never supplies or synthesizes a Listing ID. */
export function useContactShop(shopId: string) {
  const { seller } = useMarketplaceSession()
  const { openAuth } = useAuthModal()
  const router = useRouter()
  const pending = useRef<string | null>(null)
  const running = useRef(false)
  const mounted = useRef(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      pending.current = null
    }
  }, [])

  async function contact() {
    if (running.current || !shopId) return
    if (!seller) {
      pending.current = shopId
      openAuth({
        mode: 'signin',
        intent: 'contact-shop',
        onDismiss: () => {
          if (pending.current === shopId) pending.current = null
        },
      })
      return
    }
    pending.current = null
    running.current = true
    setBusy(true)
    setError('')
    try {
      const conversation = await findShopConversation(shopId)
      if (mounted.current)
        await router.push(
          `/home?section=messages&destination=${conversation.role}&conversation=${conversation.id}`
        )
    } catch (reason) {
      if (mounted.current)
        setError(
          reason instanceof Error
            ? reason.message
            : 'Unable to contact this shop.'
        )
    } finally {
      running.current = false
      if (mounted.current) setBusy(false)
    }
  }

  useEffect(() => {
    if (pending.current && pending.current !== shopId) pending.current = null
    if (seller && pending.current === shopId) void contact()
    // Resume only the original Shop after authentication.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seller?.id, shopId])

  return { contact, busy, error }
}
