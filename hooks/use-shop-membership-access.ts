import { useCallback, useEffect, useMemo, useState } from 'react'

import { useMarketplaceSession } from '@/components/listings/marketplace-session'
import { useOwnShopProfile } from '@/hooks/use-own-shop-profile'
import type { ShopMembership } from '@/types/shop-membership'

type MembershipState =
  | { status: 'loading'; membership: null; error: '' }
  | { status: 'ready'; membership: ShopMembership; error: '' }
  | {
      status: 'anonymous' | 'ineligible' | 'error'
      membership: null
      error: string
    }

const empty: MembershipState = {
  status: 'loading',
  membership: null,
  error: '',
}

class ShopMembershipRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
    this.name = 'ShopMembershipRequestError'
  }
}

async function readMembership(): Promise<ShopMembership> {
  const response = await fetch('/api/shop/membership', {
    cache: 'no-store',
    credentials: 'same-origin',
    headers: { 'X-Marketplace-Request': '1' },
  })
  const body = await response.json().catch(() => null)
  if (!response.ok)
    throw new ShopMembershipRequestError(
      body?.error || 'Shop membership is unavailable. Please retry.',
      response.status
    )
  return body as ShopMembership
}

/** Real Shop Membership access comes from server projections only. */
export function useShopMembershipAccess() {
  const { seller, loading: sessionLoading, error: sessionError } = useMarketplaceSession()
  // A Shop can only be created through the approved-owner RPC. Its owner
  // profile is therefore a server-derived Free Beta access signal, never a
  // client-side replacement for membership or Shop approval.
  const ownShop = useOwnShopProfile(!sessionLoading)
  const userId = seller?.id ?? null
  const [revision, setRevision] = useState(0)
  const scope = JSON.stringify([userId, sessionLoading, sessionError, revision])
  const [snapshot, setSnapshot] = useState<{
    scope: string
    state: MembershipState
  }>({ scope: '', state: empty })
  const state: MembershipState = sessionLoading
    ? empty
    : sessionError
      ? { status: 'error', membership: null, error: sessionError }
      : !userId
        ? { status: 'anonymous', membership: null, error: '' }
        : snapshot.scope === scope
          ? snapshot.state
          : empty

  useEffect(() => {
    let active = true
    const setState = (value: MembershipState) =>
      setSnapshot({ scope, state: value })
    if (sessionLoading || sessionError) {
      setState(empty)
      return () => {
        active = false
      }
    }
    if (!userId) {
      setState({ status: 'anonymous', membership: null, error: '' })
      return () => {
        active = false
      }
    }
    setState(empty)
    readMembership()
      .then((membership) => {
        if (active) setState({ status: 'ready', membership, error: '' })
      })
      .catch((reason) => {
        if (!active) return
        if (
          reason instanceof ShopMembershipRequestError &&
          reason.status === 403
        ) {
          setState({
            status: 'ineligible',
            membership: null,
            error: reason.message,
          })
          return
        }
        setState({
          status: 'error',
          membership: null,
          error:
            reason instanceof Error
              ? reason.message
              : 'Shop membership is unavailable. Please retry.',
        })
      })
    return () => {
      active = false
    }
  }, [sessionLoading, sessionError, userId, scope])

  const refresh = useCallback(() => setRevision((value) => value + 1), [])

  const realMembership = state.membership
  const paidAccess = Boolean(realMembership?.canOperateShop)
  const freeBetaAccess =
    !sessionLoading &&
    !sessionError &&
    Boolean(userId) &&
    ownShop.status === 'ready' &&
    Boolean(ownShop.shop) &&
    ownShop.ownerId === userId
  const realAccess = paidAccess || freeBetaAccess
  return useMemo(
    () => ({
      userId,
      status: state.status,
      membership: realMembership,
      realMembership,
      error: state.error,
      realAccess,
      freeBetaAccess,
      shopProfileStatus: ownShop.status,
      refreshShopProfile: ownShop.refresh,
      refresh,
    }),
    [
      realAccess,
      freeBetaAccess,
      ownShop.status,
      ownShop.refresh,
      refresh,
      realMembership,
      state.error,
      state.status,
      userId,
    ]
  )
}
