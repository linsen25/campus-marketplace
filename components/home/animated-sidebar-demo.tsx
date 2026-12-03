import { LoadingFields } from '@/components/ui/data-loading-skeletons'
import {
  ArrowLeft,
  Bell,
  LockKeyhole,
  MessageCircle,
  Package,
  Store,
  ClipboardList,
  Settings,
  UserRound,
} from 'lucide-react'
import dynamic from 'next/dynamic'
import { useRouter } from 'next/router'
import { AnimatePresence, useReducedMotion } from 'framer-motion'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { AnimationEvent, ReactNode, TransitionEvent } from 'react'

import { HomeListings } from '@/components/listings/home-listings'
import type { ListingLeaveGuard } from '@/components/listings/listing-form'
import { useMarketplaceSession } from '@/components/listings/marketplace-session'
import { ShopManagementTitle } from '@/components/listings/shop-management-title'
import {
  useDesktopRouteTransition,
  usePendingDestination,
} from '@/components/navigation/desktop-route-transition'
import { NotificationBell } from '@/components/notifications/notification-bell'
import { useNotifications } from '@/components/notifications/notification-state'
import type { NotificationWorkspace } from '@/lib/notification-navigation'
import type { OrderWorkspace } from '@/lib/order-workspaces'
import { NotificationsView } from '@/components/notifications/notifications-view'
import ShiningButton from '@/components/animata/button/shining-button'
import shopAnalysisStyles from '@/components/shops/shop-analysis.module.css'
import { ShopAnalysis } from '@/components/shops/shop-analytics'
import { ShopAnalysisUnlockHero } from '@/components/shops/shop-analysis-unlock-hero'
import { ShopMembershipAccess } from '@/components/shops/shop-membership-access'
import { ShopInitialSetupModal } from '@/components/shops/shop-initial-setup-modal'
import { ShopMembershipSettings } from '@/components/shops/shop-membership-settings'
import { ShopProBadge } from '@/components/shops/shop-pro-badge'
import { ShopReviewsWorkspace } from '@/components/shops/shop-reviews-workspace'
import MenuInteraction from '@/components/smooth-dropdown'
import contentRevealStyles from '@/components/ui/content-reveal.module.css'
import { LocalTabContent } from '@/components/ui/local-tab-content'
import {
  Sidebar,
  SidebarBody,
  SidebarLink,
} from '@/components/velora/animated-sidebar'
import { useProfileAvatar } from '@/hooks/use-profile-avatar'
import { useShopMembershipAccess } from '@/hooks/use-shop-membership-access'
import { Link } from '@ui/link/link'

import { AccountAnalysis } from './account-analysis'
import styles from './animated-sidebar-demo.module.css'
import { Messages } from './messages'
import { useOrderVisual } from './order-visual-context'
import { Orders } from './orders'
import type { ChartReplayHistory } from './profile-chart-animation'
import { useProfileLogout } from './profile-logout'
import { ProfileOverview } from './profile-overview'
import { ProfileChannelSummary } from './profile-channel-summary'
import { SectionHeader } from './section-header'
import { SettingsLogout } from './settings-logout'

const GradientWaves = dynamic(
  () =>
    import(
      /* webpackChunkName: 'home-gradient-waves' */ '@/components/ui/GradientWaves'
    ),
  {
    ssr: false,
  }
)

const creationHeadings = new Map([
  ['create-listing', 'Manage Resale'],
  ['create-shop-listing', 'Manage Products'],
])

type Group = 'messages' | 'orders' | 'profile' | 'resale' | 'shop'
type ShopSetupEntryAction = 'auto'
type ShopSetupTransition = {
  action: ShopSetupEntryAction
  stage: 'sidebar' | 'content'
  waitForSidebar: boolean
}

const groups: Array<{
  id: Group
  label: string
  icon: ReactNode
  badge?: ReactNode
  children: Array<{
    id: string
    label: string
    heading: string
    badge?: ReactNode
  }>
}> = [
  { id: 'profile', label: 'Profile', icon: <UserRound />, children: [] },
  {
    id: 'resale',
    label: 'My Resale',
    icon: <Package />,
    children: [
      { id: 'my-listings', label: 'Manage Resale', heading: 'Manage Resale' },
      {
        id: 'favorites',
        label: 'Resale Favorites',
        heading: 'Resale Favorites',
      },
      { id: 'resale-settings', label: 'Resale Settings', heading: 'Resale Settings' },
    ],
  },
  {
    id: 'shop',
    label: 'My Shop',
    icon: <Store />,
    badge: <ShopProBadge tier="plus" />,
    children: [
      { id: 'my-shop', label: 'Manage Products', heading: 'Manage Products' },
      {
        id: 'shop-favorites',
        label: 'Shop Favorites',
        heading: 'Shop Favorites',
      },
      {
        id: 'shop-analysis',
        label: 'Shop Analysis',
        heading: 'Shop Analysis',
      },
      { id: 'shop-reviews', label: 'Shop Reviews', heading: 'Shop Reviews' },
      {
        id: 'shop-settings',
        label: 'Shop Settings',
        heading: 'Shop Settings',
      },
    ],
  },
  {
    id: 'messages',
    label: 'Messages',
    icon: <MessageCircle />,
    children: [
      { id: 'buying', label: 'Buying', heading: 'Buying' },
      { id: 'selling', label: 'Selling', heading: 'Selling' },
    ],
  },
  {
    id: 'orders',
    label: 'Orders',
    icon: <ClipboardList />,
    children: [
      { id: 'purchases', label: 'Buying', heading: 'Buying' },
      { id: 'sales', label: 'Selling', heading: 'Selling' },
    ],
  },
]

function ShopAnalysisSetupNotice({
  isTrial,
  onSetup,
}: {
  isTrial: boolean
  onSetup: () => void
}) {
  return (
    <section className={shopAnalysisStyles.page} aria-label="Shop Analysis">
      <div className={shopAnalysisStyles.empty} role="status">
        <h2>{isTrial ? 'Pro Trial active' : 'Shop plan active'}</h2>
        <p>
          Your plan includes Shop Analytics. Set up your Shop first to start
          managing products and viewing real analytics.
        </p>
        <ShiningButton
          variant="purple"
          arrowDirection="right"
          onClick={onSetup}
        >
          Set up your shop
        </ShiningButton>
      </div>
    </section>
  )
}

// eslint-disable-next-line complexity -- Existing responsive Home destinations keep separate mobile and desktop rendering branches.
export function AnimatedSidebarDemo() {
  const router = useRouter()
  const orderVisuals = useOrderVisual()
  const navigate = useDesktopRouteTransition()
  const logout = useProfileLogout()
  const pendingDestination = usePendingDestination()
  const arrivingFromMarket = useRef(false)
  const [analysisHeaderTarget, setAnalysisHeaderTarget] =
    useState<HTMLDivElement | null>(null)
  const [username, setUsername] = useState<string | null>(null)
  const { seller } = useMarketplaceSession()
  const notifications = useNotifications()
  const markWorkspaceRead = notifications?.markWorkspaceRead
  const shopAccess = useShopMembershipAccess()
  const reducedMotion = useReducedMotion()
  const { avatarImage, saveAvatar } = useProfileAvatar(seller?.id)
  const [chartReplayToken, setChartReplayToken] = useState(0)
  const [financialFocusToken, setFinancialFocusToken] = useState(0)
  const chartReplayHistory = useRef<ChartReplayHistory>({
    activity: 0,
    marketplace: 0,
  })
  const listingGuard = useRef<ListingLeaveGuard | null>(null)
  const registerListingGuard = useCallback(
    (guard: ListingLeaveGuard | null) => {
      listingGuard.current = guard
    },
    []
  )
  const main = useRef<HTMLElement>(null)
  useEffect(() => {
    const element = main.current
    if (!element) return undefined
    let previous = element.scrollTop
    let timer: ReturnType<typeof setTimeout>
    const scrolled = () => {
      if (element.scrollTop === previous) return
      previous = element.scrollTop
      element.dataset.scrolling = 'true'
      clearTimeout(timer)
      timer = setTimeout(() => {
        delete element.dataset.scrolling
      }, 600)
    }
    element.addEventListener('scroll', scrolled, { passive: true })
    return () => {
      element.removeEventListener('scroll', scrolled)
      clearTimeout(timer)
      delete element.dataset.scrolling
    }
  }, [])
  const [desktop, setDesktop] = useState(false)
  useEffect(() => {
    const query = matchMedia('(min-width: 1024px)')
    const update = () => setDesktop(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  const [active, setActive] = useState<Group | 'notifications' | 'settings'>(
    'profile'
  )
  useEffect(() => {
    if (pendingDestination && pendingDestination.startsWith('/home')) {
      arrivingFromMarket.current = true
    } else if (pendingDestination === null && arrivingFromMarket.current) {
      arrivingFromMarket.current = false
      // The route provider releases Home only after the slide and source handoff.
      if (desktop && active === 'profile')
        setChartReplayToken((token) => token + 1)
    }
  }, [pendingDestination, desktop, active])
  const [selected, setSelected] = useState<Record<Group, string>>({
    profile: 'overview',
    resale: 'my-listings',
    shop: 'my-shop',
    messages: 'buying',
    orders: 'purchases',
  })
  const workspaceScope: NotificationWorkspace | null = active === 'messages'
    ? (selected.messages === 'selling' ? 'messages:selling' : 'messages:buying')
    : active === 'orders'
      ? (selected.orders === 'sales' ? 'orders:sales' : 'orders:purchases') : null
  const workspaceKey = `${seller?.id || ''}:${workspaceScope || ''}`
  const workspaceEntry = useRef({ key: workspaceKey, loaded: false, pending: false, done: false })
  if (workspaceEntry.current.key !== workspaceKey)
    workspaceEntry.current = { key: workspaceKey, loaded: false, pending: false, done: false }
  const acknowledgeWorkspace = useCallback((scope: NotificationWorkspace) => {
    const entry = workspaceEntry.current
    if (entry.key !== `${seller?.id || ''}:${scope}`) return
    entry.loaded = true
    if (!markWorkspaceRead || entry.pending || entry.done) return
    entry.pending = true
    void markWorkspaceRead(scope).then((ok) => {
      if (workspaceEntry.current === entry) entry.done = ok
    }).finally(() => { entry.pending = false })
  }, [markWorkspaceRead, seller?.id])
  const onMessagesLoaded = useCallback((scope: 'buying' | 'selling') => {
    acknowledgeWorkspace(scope === 'selling' ? 'messages:selling' : 'messages:buying')
  }, [acknowledgeWorkspace])
  const onOrdersLoaded = useCallback((scope: OrderWorkspace) => {
    acknowledgeWorkspace(scope === 'sales' ? 'orders:sales' : 'orders:purchases')
  }, [acknowledgeWorkspace])
  useEffect(() => {
    if (workspaceScope && workspaceEntry.current.loaded)
      acknowledgeWorkspace(workspaceScope)
  }, [workspaceScope, acknowledgeWorkspace])
  const [expanded, setExpanded] = useState<Group | null>(null)
  const [shopSetupTransition, setShopSetupTransition] =
    useState<ShopSetupTransition | null>(null)
  const [setupAction, setSetupAction] = useState<
    'auto' | 'create-shop-listing' | 'shop-analysis' | 'shop-settings' | null
  >(null)
  const shopNeedsSetup = Boolean(
    shopAccess.membership?.canProvisionInitialShop && !shopAccess.realAccess
  )
  const shopTrialNeedsSetup = Boolean(
    shopNeedsSetup && shopAccess.membership?.status === 'trial'
  )
  const setupMembershipTier = (() => {
    const membership = shopAccess.realMembership
    if (membership?.status === 'trial') return 'pro'
    if (membership?.status === 'active' || membership?.status === 'grace')
      return membership.effectiveTier
    return null
  })()
  // Membership projections are only returned after the server's verified-user
  // check; UWO verification remains a separate Session projection.
  const setupEmailVerified =
    shopAccess.status === 'ready' && Boolean(shopAccess.realMembership)
  const setupUwoVerified = seller?.uwoEmailVerified === true
  // Do not reject a deep-linked Shop destination until the server's read-only
  // membership projection has resolved.  Paid owners without a Shop may enter
  // the navigation surface only to complete the shared setup flow.
  const shopLocked =
    shopAccess.status !== 'loading' && !shopAccess.realAccess && !shopNeedsSetup
  const transitionAccount = useRef(seller?.id)
  useEffect(() => {
    if (transitionAccount.current === seller?.id) return
    transitionAccount.current = seller?.id
    setShopSetupTransition(null)
    setSetupAction(null)
  }, [seller?.id])

  const completeShopContentEntry = useCallback(() => {
    if (shopSetupTransition?.stage !== 'content') return
    setSetupAction(shopSetupTransition.action)
    setShopSetupTransition(null)
  }, [shopSetupTransition])

  const closeShopSetup = useCallback(() => {
    setShopSetupTransition(null)
    setSetupAction(null)
  }, [])

  const enterShopContent = useCallback(() => {
    setSelected((current) => ({ ...current, shop: 'my-shop' }))
    setShopSetupTransition((current) =>
      current ? { ...current, stage: 'content' } : current
    )
    void router.replace('/home?section=shop', undefined, { shallow: true })
  }, [router])

  const startShopSetupTransition = useCallback(
    (action: ShopSetupEntryAction) => {
      if (
        !shopNeedsSetup ||
        shopAccess.shopProfileStatus !== 'absent' ||
        shopSetupTransition
      )
        return false

      setActive('shop')
      setExpanded('shop')
      setShopSetupTransition({
        action,
        stage: 'sidebar',
        waitForSidebar: false,
      })
      return true
    },
    [shopAccess.shopProfileStatus, shopNeedsSetup, shopSetupTransition]
  )

  const handleShopSubmenuTransitionEnd = useCallback(
    (event: TransitionEvent<HTMLDivElement>) => {
      if (
        event.target !== event.currentTarget ||
        event.propertyName !== 'grid-template-rows' ||
        shopSetupTransition?.stage !== 'sidebar' ||
        !shopSetupTransition.waitForSidebar
      )
        return
      enterShopContent()
    },
    [enterShopContent, shopSetupTransition]
  )

  const handleShopContentAnimationEnd = useCallback(
    (event: AnimationEvent<HTMLElement>) => {
      if (
        !(event.target instanceof HTMLElement) ||
        !event.target.classList.contains(contentRevealStyles.reveal)
      )
        return
      completeShopContentEntry()
    },
    [completeShopContentEntry]
  )

  useEffect(() => {
    if (shopSetupTransition?.stage !== 'sidebar') return
    if (shopSetupTransition.waitForSidebar && desktop && !reducedMotion) return
    enterShopContent()
  }, [desktop, enterShopContent, reducedMotion, shopSetupTransition])

  useEffect(() => {
    if (shopSetupTransition?.stage !== 'content') return

    // The content reveal animation completes in 160ms. Its animationend
    // handler normally opens Setup; this fallback covers reduced motion and
    // cases where the animation event does not fire.
    const fallback = window.setTimeout(
      () => {
        completeShopContentEntry()
      },
      reducedMotion ? 0 : 220
    )

    return () => {
      window.clearTimeout(fallback)
    }
  }, [completeShopContentEntry, reducedMotion, shopSetupTransition])

  const navigationGroups = groups.map((item) => {
    if (item.id === 'shop')
      return {
        ...item,
        icon: shopLocked ? <LockKeyhole /> : <Store />,
        badge: item.badge,
        children: shopLocked
          ? item.children.filter((child) => child.id === 'shop-favorites')
          : item.children,
      }
    if (item.id === 'messages')
      return {
        ...item,
        children: item.children.map((child) => {
          const count = notifications?.workspaceCounts[child.id === 'selling' ? 'messages:selling' : 'messages:buying'] || 0
          return {
            ...child,
            badge: count ? (
              <span
                className={styles.messageUnreadBadge}
                aria-label={`${count} unread message notifications`}
              >
                {count > 99 ? '99+' : count}
              </span>
            ) : undefined,
          }
        }),
      }
    if (item.id === 'orders')
      return {
        ...item,
        children: item.children.map((child) => {
          const workspace = child.id === 'sales' ? 'sales' : 'purchases'
          const count = notifications?.workspaceCounts[workspace === 'sales' ? 'orders:sales' : 'orders:purchases'] || 0
          return {
            ...child,
            badge: count ? (
              <span
                className={styles.messageUnreadBadge}
                aria-label={`${count} unread Order updates`}
              >
                {count > 99 ? '99+' : count}
              </span>
            ) : undefined,
          }
        }),
      }
    return item
  })
  useEffect(() => {
    if (!orderVisuals.selection) return
    setActive('orders')
    setExpanded('orders')
    setSelected((current) => ({
      ...current,
      orders: orderVisuals.selection?.workspace || current.orders,
    }))
  }, [orderVisuals.selection])
  useEffect(() => {
    const syncSection = () => {
      const section = router.query.section
      if (section === 'shop-membership') {
        setActive('shop')
        setExpanded(shopLocked ? null : 'shop')
        setSelected((current) => ({ ...current, shop: 'shop-membership' }))
        return
      }
      if (section === 'settings') setActive('settings')
      if (section === 'notifications') setActive('notifications')
      if (section === 'orders') {
        setActive('orders')
        setExpanded('orders')
        setSelected((current) => ({
          ...current,
          orders: ['sales', 'selling'].includes(
            String(router.query.destination)
          )
            ? 'sales'
            : 'purchases',
        }))
      }
      if (section === 'messages') {
        setActive('messages')
        setExpanded('messages')
        setSelected((current) => ({
          ...current,
          messages:
            router.query.destination === 'selling' ? 'selling' : 'buying',
        }))
      }
      // Legacy create links open the management-owned overlay, never a second page.
      if (section === 'create-listing') {
        setActive('resale')
        setExpanded('resale')
        setSelected((current) => ({ ...current, resale: 'create-listing' }))
      }
      if (section === 'create-shop-listing') {
        setActive('shop')
        setExpanded(shopLocked ? null : 'shop')
        setSelected((current) => ({
          ...current,
          shop:
            shopLocked || shopNeedsSetup ? 'my-shop' : 'create-shop-listing',
        }))
        if (shopNeedsSetup) setSetupAction('create-shop-listing')
      }
      if (section === 'shop') {
        setActive('shop')
        setExpanded(shopLocked ? null : 'shop')
        setSelected((current) => ({
          ...current,
          shop: shopLocked ? 'shop-membership' : 'my-shop',
        }))
      }
      const target = groups.find((item) =>
        item.children.some((child) => child.id === section)
      )
      if (target) {
        setActive(target.id)
        const lockedShopTarget =
          target.id === 'shop' && shopLocked && section !== 'shop-favorites'
        setExpanded(lockedShopTarget ? null : target.id)
        setSelected((current) => ({
          ...current,
          [target.id]: lockedShopTarget ? 'shop-membership' : String(section),
        }))
      }
      if (section === 'profile' || section === 'analytics') setActive('profile')
    }
    syncSection()
    // Local sidebar selection can diverge from an unchanged URL. Reapply even
    // when a Settings link navigates to the same query as a previous visit.
    router.events.on('routeChangeComplete', syncSection)
    return () => router.events.off('routeChangeComplete', syncSection)
  }, [
    router,
    router.query.section,
    router.query.destination,
    shopLocked,
    shopNeedsSetup,
  ])
  useEffect(() => {
    if (
      shopLocked &&
      active === 'shop' &&
      selected.shop !== 'shop-membership'
    ) {
      setExpanded(null)
      setSelected((current) => ({ ...current, shop: 'shop-membership' }))
    }
  }, [active, selected.shop, shopLocked])
  // Primary entries classify child pages; explicit group selection starts at
  // its first child. Rail width/hover/pinning never calls this selection path.
  const selectSection = (
    id: Group | 'notifications' | 'settings',
    child?: string
  ) => {
    if (id === 'notifications') {
      const enter = () => {
        router.push('/home?section=notifications').catch(() => {})
      }
      if (listingGuard.current) listingGuard.current(enter)
      else enter()
      return
    }
    const replayCharts = id === 'profile'
    const alreadySelected =
      id === active && child && selected[id as Group] === child
    if (
      alreadySelected &&
      !replayCharts &&
      !(id === 'orders' && orderVisuals.selection)
    ) {
      // Clicking an already-open workspace badge is an explicit acknowledgment.
      if (workspaceScope && workspaceEntry.current.loaded && !workspaceEntry.current.pending) {
        workspaceEntry.current.done = false
        acknowledgeWorkspace(workspaceScope)
      }
      return
    }
    const select = () => {
      orderVisuals.showList()
      if (replayCharts) setChartReplayToken((token) => token + 1)
      if (alreadySelected) return
      if (id === 'shop' && shopNeedsSetup && child === 'create-shop-listing') {
        setSetupAction('create-shop-listing')
        return
      }
      if (id === 'shop' && shopLocked && child !== 'shop-favorites') {
        setActive('shop')
        setExpanded(null)
        setSelected((current) => ({ ...current, shop: 'shop-membership' }))
        return
      }
      setActive(id)
      const section = groups.find((item) => item.id === id)
      if (section) {
        const next = child ?? section.children[0]?.id ?? 'overview'
        setSelected((current) => ({ ...current, [id]: next }))
      }
    }
    if (listingGuard.current) listingGuard.current(select)
    else select()
  }
  const focusFinancialSettings = () => {
    setFinancialFocusToken((current) => current + 1)
    selectSection('settings')
  }
  const openAccountSettings = () => selectSection('settings')
  const group = groups.find((item) => item.id === active)
  const heading =
    (active === 'shop' && selected.shop === 'shop-membership'
      ? 'Shop Plans'
      : undefined) ??
    creationHeadings.get(group ? selected[group.id] : '') ??
    group?.children.find((child) => child.id === selected[group.id])?.heading ??
    group?.label ??
    (active === 'notifications' ? 'Notifications' : 'Settings')
  const managementHeading =
    heading === 'Manage Products' ? <ShopManagementTitle /> : heading

  const showContextualHeading =
    active === 'resale' ||
    active === 'shop' ||
    active === 'messages' ||
    active === 'orders'

  const contextualHeading =
    showContextualHeading && group ? (
      <span className={styles.contextualTitle}>
        <span className={styles.contextualTitleIcon} aria-hidden="true">
          {group.icon}
        </span>
        <span className={styles.contextualTitleGroup}>{group.label}</span>
        <span className={styles.contextualTitleSeparator} aria-hidden="true">
          ›
        </span>
        <span className={styles.contextualTitleCurrent}>
          {managementHeading}
        </span>
      </span>
    ) : (
      managementHeading
    )

  const renderDesktopHeaderActions = () => {
    if (!desktop) return null
    if (active === 'shop' && selected.shop === 'shop-analysis')
      return (
        <div className={shopAnalysisStyles.workspaceActions}>
          <div
            ref={setAnalysisHeaderTarget}
            className={shopAnalysisStyles.dateSlot}
            data-shop-analysis-date-slot={true}
          />
          <NotificationBell />
        </div>
      )
    return <NotificationBell />
  }
  const renderShopAnalysis = () => {
    if (
      shopAccess.status === 'loading' ||
      shopAccess.shopProfileStatus === 'loading'
    )
      return <LoadingFields label="Checking your Shop access" count={3} />

    if (shopTrialNeedsSetup)
      return (
        <>
          <ShopAnalysisUnlockHero
            onSetup={() => setSetupAction('shop-analysis')}
          />
          <section
            className={shopAnalysisStyles.demoSection}
            aria-label="Demo Shop Analytics"
          >
            <div className={shopAnalysisStyles.demoHeading}>
              <div>
                <span className={shopAnalysisStyles.demoBadge}>Demo Data</span>
                <p>
                  Example analytics. Your real shop performance will appear
                  after setup.
                </p>
              </div>
            </div>
            <ShopAnalysis
              demoAccess="trial"
              replayToken={chartReplayToken}
              headerActionsTarget={analysisHeaderTarget}
            />
          </section>
        </>
      )

    if (shopNeedsSetup)
      return (
        <ShopAnalysisSetupNotice
          isTrial={shopAccess.membership?.status === 'trial'}
          onSetup={() => setSetupAction('shop-analysis')}
        />
      )

    return (
      <ShopAnalysis
        replayToken={chartReplayToken}
        headerActionsTarget={analysisHeaderTarget}
        analyticsEnabled={Boolean(
          shopAccess.realAccess &&
            shopAccess.membership?.canUseShopAnalytics &&
            shopAccess.shopProfileStatus === 'ready'
        )}
      />
    )
  }
  return (
    <div className={styles.page} data-slot="home-sidebar-demo">
      <AnimatePresence initial={false}>
        {setupAction && (shopNeedsSetup || setupAction === 'auto') && (
          <ShopInitialSetupModal
            key="shop-initial-setup"
            emailVerified={setupEmailVerified}
            uwoVerified={setupUwoVerified}
            membershipTier={setupMembershipTier}
            onClose={closeShopSetup}
            onCreated={() => {
              const action = setupAction
              setSetupAction(null)
              window.dispatchEvent(new Event('uu-shop-profile-created'))
              void shopAccess.refreshShopProfile().finally(() => {
                shopAccess.refresh()
                if (
                  action === 'create-shop-listing' ||
                  action === 'shop-analysis' ||
                  action === 'shop-settings'
                ) {
                  setActive('shop')
                  setExpanded('shop')
                  setSelected((current) => ({ ...current, shop: action }))
                }
              })
            }}
          />
        )}
      </AnimatePresence>
      {desktop ? (
        <div
          className={styles.ambient}
          data-home-ambient="true"
          aria-hidden="true"
        >
          <GradientWaves
            horizonColor="#9000ff"
            waveColor="#ff9ffc"
            crestColor="#ffb3b3"
            zoom={0.8}
            height={2}
            waveScale={0.8}
            brightness={0.8}
            mouseInteraction={false}
          />
        </div>
      ) : (
        <div
          className={styles.mobileAmbient}
          data-home-ambient="true"
          aria-hidden="true"
        >
          <GradientWaves
            horizonColor="#9000ff"
            waveColor="#ff9ffc"
            crestColor="#ffb3b3"
            speed={0.4}
            amplitude={2.5}
            waveScale={0.6}
            waveRatio={0.9}
            swell={35}
            turbulence={20}
            tilt={1.11}
            zoom={1}
            height={-12}
            fogDepth={15}
            detail="medium"
            brightness={1}
            opacity={1}
            mouseInteraction={true}
            parallaxStrength={0.5}
            grain={true}
            grainIntensity={0.05}
          />
        </div>
      )}
      <div className={styles.mobileShell}>
        <header className={styles.mobileHeader} data-home-mobile-header="true">
          <h1 className={styles.mobileTitle}>{contextualHeading}</h1>
          {!desktop &&
            (active === 'shop' && selected.shop === 'shop-analysis' ? (
              <div className={shopAnalysisStyles.workspaceActions}>
                <div
                  ref={setAnalysisHeaderTarget}
                  className={shopAnalysisStyles.dateSlot}
                  data-shop-analysis-date-slot={true}
                />
                <NotificationBell />
              </div>
            ) : (
              <NotificationBell />
            ))}
          <MenuInteraction
            compact={true}
            items={[
              ...navigationGroups,
              {
                id: 'notifications',
                label: 'Notifications',
                icon: <Bell />,
              },
              { id: 'settings', label: 'Settings', icon: <Settings /> },
            ]}
            activeItem={active}
            selectedChild={group ? selected[group.id] : undefined}
            onSelect={(id, child) =>
              selectSection(id as Group | 'notifications' | 'settings', child)
            }
          />
        </header>
        <main
          className={styles.mobileMain}
          onAnimationEnd={handleShopContentAnimationEnd}
        >
          {!desktop && workspaceScope && notifications?.workspaceError && (
            <div className={styles.workspaceNotice} role="status">
              {notifications.workspaceError}{' '}
              <button type="button" onClick={() => {
                if (workspaceEntry.current.loaded && !workspaceEntry.current.pending) {
                  workspaceEntry.current.done = false
                  acknowledgeWorkspace(workspaceScope)
                } else void notifications.refresh()
              }}>Retry</button>
            </div>
          )}
          {!desktop && active === 'notifications' && <NotificationsView />}
          {!desktop && active === 'profile' && (
            <LocalTabContent tab={selected.profile}>
              <ProfileOverview
                showHeading={false}
                avatarImage={avatarImage}
                onAccountSettings={openAccountSettings}
                onFinancialSettings={focusFinancialSettings}
                onUsername={setUsername}
                onAvatarSave={saveAvatar}
              />
              <ProfileChannelSummary
                key={seller?.id || 'anonymous-profile-summary'}
                username={username}
                avatarImage={avatarImage}
                membership={shopAccess.membership}
                membershipStatus={shopAccess.status}
                freeBetaAccess={shopAccess.freeBetaAccess}
                onResaleSettings={() => selectSection('resale', 'resale-settings')}
                onShopSettings={() => selectSection('shop', 'shop-settings')}
              />
              <AccountAnalysis
                replayToken={chartReplayToken}
                replayHistory={chartReplayHistory}
              />
            </LocalTabContent>
          )}
          {!desktop && active === 'messages' && (
            <Messages
              destination={selected.messages}
              mobile={true}
              onWorkspaceLoaded={onMessagesLoaded}
            />
          )}
          {!desktop && active === 'orders' && (
            <Orders
              key={selected.orders}
              destination={selected.orders}
              desktop={desktop}
              onNavigate={(mode) => selectSection('orders', mode)}
              onWorkspaceLoaded={onOrdersLoaded}
            />
          )}
          {!desktop && active === 'resale' && selected.resale === 'resale-settings' && (
            <ProfileOverview
              resaleSettings={true}
              key={seller?.id || 'anonymous-resale-settings'}
              avatarImage={avatarImage}
              onAvatarSave={saveAvatar}
              onFinancialSettings={focusFinancialSettings}
              onUsername={setUsername}
            />
          )}
          {!desktop && active === 'settings' && (
            <ProfileOverview
              settings={true}
              key={seller?.id || 'anonymous-settings'}
              avatarImage={avatarImage}
              financialFocusToken={financialFocusToken}
              sessionAction={
                <SettingsLogout onConfirm={() => logout(username)} />
              }
              onFinancialSettings={focusFinancialSettings}
              onAvatarSave={saveAvatar}
              onUsername={setUsername}
            />
          )}
          {!desktop &&
            active === 'shop' &&
            selected.shop === 'shop-membership' && (
              <ShopMembershipAccess
                status={shopAccess.status}
                membership={shopAccess.membership}
                error={shopAccess.error}
                shopProfileStatus={shopAccess.shopProfileStatus}
                userId={shopAccess.userId}
                onRetry={shopAccess.refresh}
                onSetupRequested={() => startShopSetupTransition('auto')}
                onTrialClaimed={() => {
                  shopAccess.refresh()
                  setActive('shop')
                  setExpanded('shop')
                  setSelected((current) => ({ ...current, shop: 'my-shop' }))
                  setSetupAction('auto')
                }}
              />
            )}
          {!desktop && active === 'shop' && selected.shop === 'shop-reviews' && <ShopReviewsWorkspace key={seller?.id} username={username} />}
          {!desktop &&
            active === 'shop' &&
            selected.shop === 'shop-settings' && (
              <ShopMembershipSettings
                membership={shopAccess.membership}
                membershipStatus={shopAccess.status}
                onSetupRequested={() => setSetupAction('shop-settings')}
              />
            )}
          {!desktop &&
            active === 'shop' &&
            selected.shop === 'shop-analysis' &&
            renderShopAnalysis()}
          {!desktop &&
            (active === 'resale' || active === 'shop') &&
            !['shop-analysis', 'shop-membership', 'shop-settings', 'shop-reviews', 'resale-settings'].includes(
              selected[active]
            ) && (
              <HomeListings
                key={active}
                page={selected[active]}
                onGuardChange={registerListingGuard}
                onSelect={(page) => {
                  listingGuard.current = null
                  setSelected((current) => ({ ...current, [active]: page }))
                }}
                onShopSetupRequired={
                  shopNeedsSetup
                    ? () => setSetupAction('create-shop-listing')
                    : undefined
                }
              />
            )}
        </main>
      </div>
      <Sidebar className={styles.frame}>
        <SidebarBody
          className={styles.navigation}
          logo={
            <Link
              href="/listings"
              className={styles.mark}
              aria-label="Back to Market"
              onClick={(event) => navigate(event, '/listings')}
            >
              <ArrowLeft aria-hidden="true" />
            </Link>
          }
          title="Back to Market"
          footer={
            <>
              <SidebarLink
                href="/home?section=notifications"
                label="Notifications"
                icon={<Bell />}
                active={active === 'notifications'}
                onClick={(event) => {
                  event.preventDefault()
                  selectSection('notifications')
                }}
              />
              <SidebarLink
                href="#settings"
                label="Settings"
                icon={<Settings />}
                active={active === 'settings'}
                onClick={(event) => {
                  event.preventDefault()
                  selectSection('settings')
                }}
              />
            </>
          }
        >
          {navigationGroups.map((item) => (
            <div key={item.id}>
              <SidebarLink
                href={`#${item.id}`}
                label={item.label}
                aria-label={item.label}
                badge={item.badge}
                icon={item.icon}
                active={active === item.id}
                aria-expanded={
                  item.children.length ? expanded === item.id : undefined
                }
                onClick={(event) => {
                  event.preventDefault()
                  if (item.id === 'shop' && shopLocked) {
                    selectSection('shop')
                  } else if (item.id === 'resale' || item.id === 'shop') {
                    setExpanded((current) =>
                      current === item.id ? null : item.id
                    )
                  } else {
                    setExpanded(item.children.length ? item.id : null)
                    selectSection(item.id)
                  }
                }}
              />
              {item.children.length > 0 && (
                <div
                  className={styles.submenu}
                  data-open={expanded === item.id || undefined}
                  onTransitionEnd={
                    item.id === 'shop'
                      ? handleShopSubmenuTransitionEnd
                      : undefined
                  }
                >
                  <div className={styles.submenuInner}>
                    {item.children.map((child) => (
                      <button
                        key={child.id}
                        type="button"
                        className={styles.child}
                        aria-label={child.label}
                        aria-current={
                          active === item.id && selected[item.id] === child.id
                            ? 'page'
                            : undefined
                        }
                        onClick={() => selectSection(item.id, child.id)}
                      >
                        {child.label}
                        {child.badge && (
                          <span className={styles.childBadge}>
                            {child.badge}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ))}
        </SidebarBody>
        <main
          ref={main}
          className={styles.main}
          data-home-main="true"
          onAnimationEnd={handleShopContentAnimationEnd}
        >
          <SectionHeader
            title={
              active === 'profile' && selected.profile === 'overview'
                ? 'Profile'
                : contextualHeading
            }
          >
            {renderDesktopHeaderActions()}
          </SectionHeader>
          {desktop && workspaceScope && notifications?.workspaceError && (
            <div className={styles.workspaceNotice} role="status">
              {notifications.workspaceError}{' '}
              <button type="button" onClick={() => {
                if (workspaceEntry.current.loaded && !workspaceEntry.current.pending) {
                  workspaceEntry.current.done = false
                  acknowledgeWorkspace(workspaceScope)
                } else void notifications.refresh()
              }}>Retry</button>
            </div>
          )}
          {desktop && active === 'notifications' && <NotificationsView />}
          {desktop && active === 'profile' && (
            <>
              <ProfileOverview
                avatarImage={avatarImage}
                onAccountSettings={openAccountSettings}
                onFinancialSettings={focusFinancialSettings}
                onUsername={setUsername}
                onAvatarSave={saveAvatar}
              />
              <ProfileChannelSummary
                key={seller?.id || 'anonymous-profile-summary'}
                username={username}
                avatarImage={avatarImage}
                membership={shopAccess.membership}
                membershipStatus={shopAccess.status}
                freeBetaAccess={shopAccess.freeBetaAccess}
                onResaleSettings={() => selectSection('resale', 'resale-settings')}
                onShopSettings={() => selectSection('shop', 'shop-settings')}
              />
              <AccountAnalysis
                replayToken={chartReplayToken}
                replayHistory={chartReplayHistory}
              />
            </>
          )}
          {desktop && active === 'messages' && (
            <Messages
              destination={selected.messages}
              onWorkspaceLoaded={onMessagesLoaded}
            />
          )}
          {desktop && active === 'orders' && (
            <Orders
              key={selected.orders}
              destination={selected.orders}
              desktop={desktop}
              onNavigate={(mode) => selectSection('orders', mode)}
              onWorkspaceLoaded={onOrdersLoaded}
            />
          )}
          {desktop && active === 'resale' && selected.resale === 'resale-settings' && (
            <ProfileOverview
              resaleSettings={true}
              key={seller?.id || 'anonymous-resale-settings'}
              avatarImage={avatarImage}
              onAvatarSave={saveAvatar}
              onFinancialSettings={focusFinancialSettings}
              onUsername={setUsername}
            />
          )}
          {desktop && active === 'settings' && (
            <ProfileOverview
              settings={true}
              key={seller?.id || 'anonymous-settings'}
              avatarImage={avatarImage}
              financialFocusToken={financialFocusToken}
              sessionAction={
                <SettingsLogout onConfirm={() => logout(username)} />
              }
              onFinancialSettings={focusFinancialSettings}
              onAvatarSave={saveAvatar}
              onUsername={setUsername}
            />
          )}
          {desktop && active === 'shop' && selected.shop === 'shop-membership' && (
            <ShopMembershipAccess
              status={shopAccess.status}
              membership={shopAccess.membership}
              error={shopAccess.error}
              shopProfileStatus={shopAccess.shopProfileStatus}
              userId={shopAccess.userId}
              onRetry={shopAccess.refresh}
              onSetupRequested={() => startShopSetupTransition('auto')}
              onTrialClaimed={() => {
                shopAccess.refresh()
                setActive('shop')
                setExpanded('shop')
                setSelected((current) => ({ ...current, shop: 'my-shop' }))
                setSetupAction('auto')
              }}
            />
          )}
          {desktop && active === 'shop' && selected.shop === 'shop-reviews' && <ShopReviewsWorkspace key={seller?.id} username={username} />}
          {desktop &&
            active === 'shop' &&
            selected.shop === 'shop-settings' && (
              <ShopMembershipSettings
                membership={shopAccess.membership}
                membershipStatus={shopAccess.status}
                onSetupRequested={() => setSetupAction('shop-settings')}
              />
            )}
          {desktop &&
            active === 'shop' &&
            selected.shop === 'shop-analysis' &&
            renderShopAnalysis()}
          {desktop &&
            (active === 'resale' || active === 'shop') &&
            !['shop-analysis', 'shop-membership', 'shop-settings', 'shop-reviews', 'resale-settings'].includes(
              selected[active]
            ) && (
              <HomeListings
                key={active}
                page={selected[active]}
                onGuardChange={registerListingGuard}
                onSelect={(page) => {
                  listingGuard.current = null
                  setSelected((current) => ({ ...current, [active]: page }))
                }}
                onShopSetupRequired={
                  shopNeedsSetup
                    ? () => setSetupAction('create-shop-listing')
                    : undefined
                }
              />
            )}
        </main>
      </Sidebar>
    </div>
  )
}
