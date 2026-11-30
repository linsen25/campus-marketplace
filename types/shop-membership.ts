/** Server-derived owner projection; never a request granting paid entitlement. */
export type ShopMembership = {
  evaluatedAt: string
  revision: number
  status: 'active' | 'grace' | 'suspended' | 'trial' | null
  /**
   * `provider_coverage_ended` is a read-only Provider Term outcome. It never
   * grants access; it lets the UI render an expired paid term instead of
   * treating the safe projection as an unavailable dependency.
   */
  reason: 'no_shop' | 'not_started' | 'provider_coverage_ended' | null
  effectiveTier: 'plus' | 'pro' | null
  currentTermStart: string | null
  currentTermEnd: string | null
  graceEndsAt: string | null
  nextBoundaryAt: string | null
  trialClaimed: boolean
  trialEligible: boolean
  maxActiveProducts: 0 | 40 | 100
  canOperateShop: boolean
  /** Paid Provider coverage may provision the first Shop, but cannot operate one. */
  canProvisionInitialShop: boolean
  canUseShopAnalytics: boolean
  proPromotionEligible: boolean
  accessCycleId: string | null
  scheduledTier: 'plus' | 'pro' | null
  scheduledAt: string | null
  purchaseMode: 'auto_renew' | 'one_month' | null
}
