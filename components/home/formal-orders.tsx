import { ContentReadError } from '@/components/listings/content-state-error'
import { ArrowDownWideNarrow, ChevronDown } from 'lucide-react'
import { useRouter } from 'next/router'
import { useEffect, useMemo, useState } from 'react'

import ShiningButton from '@/components/animata/button/shining-button'
import FilterInteraction from '@/components/filter-interaction'
import actionStyles from '@/components/listings/card-actions.module.css'
import { WorkspaceEmpty } from '@/components/listings/workspace-empty'
import { useMarketplaceSession } from '@/components/listings/marketplace-session'
import { SegmentedContent } from '@/components/ui/segmented-content'
import { useFormalOrders } from '@/hooks/use-formal-orders'
import {
  filterOrderList,
  orderListOutcome,
} from '@/lib/order-list-presentation'
import type { OrderListBucket } from '@/lib/order-list-presentation'
import { orderStatusLabel } from '@/lib/order-terminal-presentation'
import {
  formatOrderVisualAmount,
  fulfillmentLabels,
} from '@/lib/order-visual-preview'
import type { OrderWorkspace } from '@/lib/order-workspaces'
import { orderWorkspaceLabels } from '@/lib/order-workspaces'
import { getReviewEligibility } from '@/lib/reviews-api'
import type { FormalOrder } from '@/types/order'
import type { ReviewSubjectType } from '@/types/review'

import workspace from '../listings/listing-workspace.module.css'

import { FormalOrderDetail } from './formal-order-detail'
import { OrderCountdown } from './order-countdown'
import {
  OrderListBadge,
  OrderListCard,
  OrderStatusTabs,
} from './order-list-presentation'
import listStyles from './order-list-presentation.module.css'
import { OrderListingProvenance } from './order-listing-provenance'
import type { ReviewState } from './order-history-detail'
import {
  OrderListSkeleton,
  OrderDetailSkeleton,
  OrderLoadError,
} from './order-loading'

function orderFulfillmentLabel(order: FormalOrder) {
  if (order.protocolVersion !== 2)
    return order.snapshot.draft.fulfillment === 'meet'
      ? 'Meeting'
      : fulfillmentLabels[order.snapshot.draft.fulfillment]
  const fulfillment = order.v2?.terms.fulfillment
  if (fulfillment === 'on_campus') return 'Meeting'
  return fulfillment === 'delivery' ? 'Delivery' : undefined
}
function OrderState({ order, offset }: { order: FormalOrder; offset: number }) {
  const outcome = orderListOutcome(order)
  const label =
    outcome === 'Completed' || outcome === 'Refunded'
      ? outcome
      : orderStatusLabel(order)
  return (
    <div>
      <OrderListBadge label={label} outcome={outcome} />
      {outcome && <p>{outcome} order.</p>}
      {!outcome &&
        order.paymentStatus !== 'paid' &&
        order.reservationExpiresAt && (
          <p>
            <OrderCountdown
              expiresAt={Date.parse(order.reservationExpiresAt)}
              serverOffsetMs={offset}
              suffix="reservation remaining"
            />
          </p>
        )}
      {!outcome && (
        <p className={workspace.hint}>
          {order.v2?.terms.paymentMode === 'external'
            ? 'Paid outside UU \u00b7 No UU payment protection'
            : 'Payment integration is not enabled yet.'}
        </p>
      )}
    </div>
  )
}
type FormalOrdersProps = {
  mode: OrderWorkspace
  onWorkspaceLoaded?: (workspace: OrderWorkspace) => void | Promise<void>
}

// Orders and their review/detail state belong to one account and workspace.
export function FormalOrders(props: FormalOrdersProps) {
  const { seller } = useMarketplaceSession()
  return <ScopedFormalOrders key={`${seller?.id ?? 'anonymous'}:${props.mode}`} {...props} />
}

function ScopedFormalOrders({ mode, onWorkspaceLoaded }: FormalOrdersProps) {
  const query = useFormalOrders(mode)
  const router = useRouter()
  const selected =
    typeof router.query.order === 'string' &&
    router.query.section === 'orders' &&
    router.query.destination === mode
      ? router.query.order
      : null
  const orders = useMemo(() => query.data?.orders || [], [query.data?.orders])
  const order = orders.find((value) => value.id === selected)
  const [bucket, setBucket] = useState<OrderListBucket>(() =>
    router.query.orderView === 'history' ? 'history' : 'active'
  )
  const [historyFilter, setHistoryFilter] = useState<
    'all' | 'to-review' | 'completed' | 'cancelled' | 'expired' | 'refunded'
  >('all')
  const [historyMenuOpen, setHistoryMenuOpen] = useState(false)
  const [reviewStates, setReviewStates] = useState<Record<string, ReviewState>>(
    {}
  )

  useEffect(() => {
    if (!router.isReady) return
    if (
      router.query.orderView === 'history' ||
      router.query.orderView === 'active'
    ) {
      setBucket(router.query.orderView)
    }
  }, [router.isReady, router.query.orderView])

  // Orders are acknowledged only after the selected server workspace has
  // loaded successfully. The parent de-duplicates zero-count acknowledgments
  // and never clears the opposite workspace.
  useEffect(() => {
    if (!query.data || query.loading || query.error || !query.userId) return
    void onWorkspaceLoaded?.(mode)
  }, [
    mode,
    onWorkspaceLoaded,
    query.data,
    query.error,
    query.loading,
    query.userId,
  ])

  const reviewableOrders = useMemo(
    () =>
      orders.filter(
        (value) =>
          value.buyerId === query.userId && value.lifecycle === 'completed'
      ),
    [orders, query.userId]
  )
  useEffect(() => {
    let active = true
    if (!reviewableOrders.length) {
      setReviewStates({})
      return () => {
        active = false
      }
    }
    Promise.all(
      reviewableOrders.map(async (value) => {
        const subjects: ReviewSubjectType[] =
          value.listingProvenance?.channel === 'shop'
            ? ['shop', 'shop_product']
            : ['resale_seller', 'resale_product']
        try {
          const entries = await Promise.all(
            subjects.map(async (subject) => [
              subject,
              await getReviewEligibility(value.id, subject),
            ])
          )
          return [value.id, Object.fromEntries(entries)] as const
        } catch {
          return [value.id, { unavailable: true }] as const
        }
      })
    ).then((entries) => {
      if (active) setReviewStates(Object.fromEntries(entries))
    })
    return () => {
      active = false
    }
  }, [reviewableOrders])

  const canRate = (value: FormalOrder) => {
    const state = reviewStates[value.id]
    return value.buyerId === query.userId && orderListOutcome(value) === 'Completed' &&
      Boolean(state && !('unavailable' in state && state.unavailable) &&
        Object.values(state).some((entry) => typeof entry === 'object' && entry.eligible && !entry.alreadyReviewed))
  }
  const bucketOrders = filterOrderList(orders, bucket)
  const visibleOrders =
    bucket !== 'history' || historyFilter === 'all'
      ? bucketOrders
      : bucketOrders.filter((value) => {
          if (historyFilter === 'to-review') return canRate(value)
          return orderListOutcome(value)?.toLowerCase() === historyFilter
        })
  const navigate = (id?: string, nextBucket = bucket, rate = false) => {
    const navigationQuery = { ...router.query }
    delete navigationQuery.order
    delete navigationQuery.rateOrder
    return router
      .push(
        {
          pathname: router.pathname,
          query: {
            ...navigationQuery,
            section: 'orders',
            destination: mode,
            orderView: nextBucket,
            ...(id ? { order: id } : {}),
            ...(id && rate ? { rateOrder: id } : {}),
          },
        },
        undefined,
        {
          shallow: true,
          ...(!id && nextBucket !== bucket ? { scroll: false } : {}),
        }
      )
      .catch(() => {})
  }
  if (query.loading)
    return selected ? <OrderDetailSkeleton /> : <OrderListSkeleton />
  if (query.error && !query.data)
    return (
      <OrderLoadError message={query.error} onRetry={() => query.retry()} />
    )
  if (!query.userId)
    return <WorkspaceEmpty>Sign in to view your {mode}.</WorkspaceEmpty>
  if (order && query.userId)
    return (
      <>
        <FormalOrderDetail
          key={order.id}
          order={order}
          userId={query.userId}
          offset={query.offset}
          mode={mode}
          fromActiveWorkspace={router.query.orderView === 'active' || (router.query.orderView !== 'history' && bucket === 'active')}
          onBack={() => {
            if (order.lifecycle === 'completed') {
              setBucket('history')
              setHistoryFilter('all')
              void navigate(undefined, 'history')
            } else void navigate()
          }}
          onRefresh={() => query.refreshOrder(order.id)}
          onUpdated={(value, serverTime) => query.applyOrder(value, serverTime)}
          onCancelled={(value, serverTime) => {
            if (query.applyOrder(value, serverTime)) navigate(undefined, 'history')
          }}
          reviewState={reviewStates[order.id]}
          canRate={canRate(order)}
          autoRate={router.query.rateOrder === order.id}
          onGoToReview={() => navigate(order.id, 'history', true)}
          onRateOpened={() => {
            const nextQuery = { ...router.query }
            delete nextQuery.rateOrder
            void router.replace({ pathname: router.pathname, query: nextQuery }, undefined, { shallow: true, scroll: false })
          }}
        />
        {query.error && <p role="alert">{query.error}</p>}
      </>
    )
  if (selected)
    return (
      <div role="alert">
        <p>Order not found or not accessible in this workspace.</p>
        <span className={actionStyles.single}>
          <ShiningButton
            variant="red"
            desktopAppearance={true}
            onClick={() => navigate()}
          >
            {orderWorkspaceLabels[mode]}
          </ShiningButton>
        </span>
      </div>
    )
  return (
    <section className={workspace.workspace} aria-label="Orders">
      <div className={listStyles.orderToolbar}>
        <OrderStatusTabs
          bucket={bucket}
          activeCount={filterOrderList(orders, 'active').length}
          historyCount={filterOrderList(orders, 'history').length}
          onChange={(next) => {
            setHistoryMenuOpen(false)
            setBucket(next)
          }}
        />
        {bucket === 'history' && (
          <div className={listStyles.historyFilter}>
            <FilterInteraction
              label="History filter"
              appearance="select"
              options={[
                { value: 'all', label: 'All' },
                { value: 'to-review', label: 'To Review' },
                { value: 'completed', label: 'Completed' },
                { value: 'cancelled', label: 'Cancelled' },
                { value: 'expired', label: 'Expired' },
                { value: 'refunded', label: 'Refunded' },
              ]}
              value={historyFilter}
              onChange={(value) =>
                setHistoryFilter(
                  value as
                    | 'all'
                    | 'to-review'
                    | 'completed'
                    | 'cancelled'
                    | 'expired'
                    | 'refunded'
                )
              }
              isOpen={historyMenuOpen}
              onOpenChange={setHistoryMenuOpen}
              triggerClassName={listStyles.historyFilterTrigger}
              triggerContent={<><ArrowDownWideNarrow size={16} /><span>{{ all: 'All', 'to-review': 'To Review', completed: 'Completed', cancelled: 'Cancelled', expired: 'Expired', refunded: 'Refunded' }[historyFilter]}</span><ChevronDown size={14} /></>}
              hasChevron
            />
          </div>
        )}
      </div>
      <SegmentedContent value={bucket} index={bucket === 'history' ? 1 : 0}>
        {query.error && (
          <ContentReadError compact title="Unable to load orders" message={query.error} variant="green" retryLabel="Retry Orders" onRetry={() => query.retry()} />
        )}
        <section
          aria-label={orderWorkspaceLabels[mode]}
          data-order-workspace={mode}
        >
          {visibleOrders.length ? (
            <div className={listStyles.list}>
              {visibleOrders.map((value) => (
                <OrderListCard
                  key={value.id}
                  id={value.id}
                  title={value.snapshot.listing.title}
                  images={value.snapshot.listing.photoUrls}
                  amount={formatOrderVisualAmount(value.itemAmount)}
                  fulfillment={orderFulfillmentLabel(value)}
                  outcome={orderListOutcome(value)}
                  actionLabel={bucket === 'history' ? (canRate(value) ? 'View & Rate Order' : 'View History') : undefined}
                  provenance={
                    <OrderListingProvenance
                      provenance={value.listingProvenance}
                    />
                  }
                  state={<OrderState order={value} offset={query.offset} />}
                  onOpen={() => navigate(value.id, bucket)}
                />
              ))}
            </div>
          ) : (
            <WorkspaceEmpty className={listStyles.orderEmptyState}>
              {bucket === 'active'
                ? 'No active orders'
                : 'No order history yet.'}
            </WorkspaceEmpty>
          )}
        </section>
      </SegmentedContent>
    </section>
  )
}
