import { useCallback, useEffect, useMemo, useState } from 'react'

import { useMarketplaceSession } from '@/components/listings/marketplace-session'
import { useOwnShopProfile } from '@/hooks/use-own-shop-profile'
import type { ShopMembership } from '@/types/shop-membership'

export type DevShopTier = 'plus' | 'pro'
export type DevShopSimulationPhase = 'eligible' | 'trial'
type Simulation = {
  tier: DevShopTier
  phase: DevShopSimulationPhase
  startedAt: string
}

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
const devOnly = process.env.NODE_ENV === 'development'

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

function storageKey(userId: string) {
  return `uu-v1:dev-shop-membership:${userId}`
}

function readSimulation(userId: string): Simulation | null {
  if (!devOnly || typeof window === 'undefined') return null
  try {
    const value = window.localStorage.getItem(storageKey(userId))
    // Preserve legacy local UI previews without granting them any authority.
    if (value === 'plus' || value === 'pro')
      return {
        tier: value,
        phase: 'trial',
        startedAt: new Date().toISOString(),
      }
    const parsed: unknown = value ? JSON.parse(value) : null
    if (
      parsed &&
      typeof parsed === 'object' &&
      ((parsed as Simulation).tier === 'plus' ||
        (parsed as Simulation).tier === 'pro') &&
      typeof (parsed as Simulation).startedAt === 'string'
    )
      return {
        tier: (parsed as Simulation).tier,
        // Prior UI-only previews did not persist a phase; treat those old
        // `plus`/`pro` snapshots as the safe display-only Trial state.
        phase:
          (parsed as Simulation).phase === 'eligible' ? 'eligible' : 'trial',
        startedAt: (parsed as Simulation).startedAt,
      }
    return null
  } catch {
    return null
  }
}

function simulatedMembership(simulation: Simulation): ShopMembership {
  const startedAt = simulation.startedAt
  const end = new Date(
    new Date(startedAt).getTime() + 60 * 86400000
  ).toISOString()
  if (simulation.phase === 'eligible')
    return {
      evaluatedAt: startedAt,
      revision: 0,
      status: null,
      reason: 'no_shop',
      effectiveTier: null,
      currentTermStart: null,
      currentTermEnd: null,
      graceEndsAt: null,
      nextBoundaryAt: null,
      trialClaimed: false,
      trialEligible: true,
      maxActiveProducts: 0,
      canOperateShop: false,
      canProvisionInitialShop: false,
      canUseShopAnalytics: false,
      proPromotionEligible: false,
      accessCycleId: null,
      scheduledTier: null,
      scheduledAt: null,
      purchaseMode: null,
    }
  return {
    evaluatedAt: startedAt,
    revision: 1,
    status: 'trial',
    reason: 'no_shop',
    effectiveTier: 'pro',
    currentTermStart: startedAt,
    currentTermEnd: end,
    graceEndsAt: null,
    nextBoundaryAt: end,
    trialClaimed: true,
    trialEligible: false,
    maxActiveProducts: 0,
    canOperateShop: false,
    canProvisionInitialShop: true,
    canUseShopAnalytics: false,
    proPromotionEligible: false,
    accessCycleId: null,
    scheduledTier: null,
    scheduledAt: null,
    purchaseMode: null,
  }
}

/**
 * Reads the server's membership projection without granting authority. A
 * development-only localStorage value may unlock presentation-only Shop demo
 * routes for the signed-in user; it never reaches an API, database, or payment
 * provider and cannot make a protected server action succeed.
 */
export function useShopMembershipAccess() {
  const { seller, loading: sessionLoading } = useMarketplaceSession()
  // A Shop can only be created through the approved-owner RPC. Its owner
  // profile is therefore a server-derived Free Beta access signal, never a
  // client-side replacement for membership or Shop approval.
  const ownShop = useOwnShopProfile(!sessionLoading)
  const userId = seller?.id ?? null
  const [state, setState] = useState<MembershipState>(empty)
  const [simulation, setSimulation] = useState<Simulation | null>(null)
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    setSimulation(userId ? readSimulation(userId) : null)
  }, [userId])

  useEffect(() => {
    let active = true
    if (sessionLoading) {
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
  }, [sessionLoading, userId, revision])

  const writeSimulation = useCallback(
    (phase: DevShopSimulationPhase, tier: DevShopTier = 'pro'): boolean => {
      if (!devOnly || !userId) return false
      const next: Simulation = {
        tier,
        phase,
        startedAt: new Date().toISOString(),
      }
      try {
        window.localStorage.setItem(storageKey(userId), JSON.stringify(next))
        setSimulation(next)
        return true
      } catch {
        /* Development preview stays locked when local persistence is unavailable. */
        return false
      }
    },
    [userId]
  )
  const simulateTrialEligible = useCallback(
    () => writeSimulation('eligible'),
    [writeSimulation]
  )
  const claimSimulatedProTrial = useCallback(() => {
    if (simulation?.phase !== 'eligible') return false
    return writeSimulation('trial', 'pro')
  }, [simulation?.phase, writeSimulation])
  // Exit is intentionally a UI transition back to the simulated pre-claim
  // state. It never resets a server Trial, command, term, or Shop.
  const exitSimulatedMembership = useCallback(
    () => writeSimulation('eligible'),
    [writeSimulation]
  )
  const clearSimulation = useCallback(() => {
    if (!devOnly || !userId) return
    try {
      window.localStorage.removeItem(storageKey(userId))
    } catch {
      /* A blocked storage implementation cannot grant any UI access. */
    }
    setSimulation(null)
  }, [userId])
  const refresh = useCallback(() => setRevision((value) => value + 1), [])

  const realMembership = state.membership
  const displayMembership = simulation
    ? simulatedMembership(simulation)
    : realMembership
  const displayStatus: MembershipState['status'] = simulation
    ? 'ready'
    : state.status
  const paidAccess = Boolean(realMembership?.canOperateShop)
  const freeBetaAccess =
    ownShop.status === 'ready' &&
    Boolean(ownShop.shop) &&
    ownShop.ownerId === userId
  const realAccess = paidAccess || freeBetaAccess
  // Browser simulation is strictly visual and must never unlock real Shop
  // APIs, listing creation, analytics, or provisioning paths.
  const access = realAccess
  return useMemo(
    () => ({
      userId,
      status: displayStatus,
      membership: displayMembership,
      realMembership,
      error: state.error,
      realAccess,
      freeBetaAccess,
      shopProfileStatus: ownShop.status,
      refreshShopProfile: ownShop.refresh,
      simulation: devOnly ? simulation?.tier ?? null : null,
      simulationPhase: devOnly ? simulation?.phase ?? null : null,
      simulationStartedAt: devOnly ? simulation?.startedAt ?? null : null,
      canAccessShopUi: access,
      devSimulationEnabled: devOnly,
      simulateTrialEligible,
      claimSimulatedProTrial,
      exitSimulatedMembership,
      clearSimulation,
      refresh,
    }),
    [
      access,
      clearSimulation,
      realAccess,
      freeBetaAccess,
      ownShop.status,
      ownShop.refresh,
      refresh,
      displayMembership,
      displayStatus,
      realMembership,
      simulateTrialEligible,
      claimSimulatedProTrial,
      exitSimulatedMembership,
      simulation,
      state.error,
      userId,
    ]
  )
}
