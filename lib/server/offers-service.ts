import { ListingApiError } from '@/lib/listing-validation'
import { validDeliveryDate } from '@/lib/offer-delivery-dates'
import { createTrustedFinancialClient } from '@/lib/server/financial-capabilities-service'
import { privateAddress, verifyDeliverySelection, verifyMeetingSelection } from '@/lib/server/offer-delivery-address'
import { validMeetingReference } from '@/lib/meeting-location'
import {
  SellerPayoutNotReadyError,
  sellerPayoutNotReady,
} from '@/lib/order-payout-error'
import { requireMarketplaceUser } from '@/lib/server/marketplace-auth'
import { messageUuid } from '@/lib/server/messages-environment'
import { requireOrderRequestEnvironment } from '@/lib/server/order-request-service'
import { prepareOrderSnapshotMedia } from '@/lib/server/order-snapshot-media'
import { createMarketplaceClient } from '@/lib/supabase/server'
import type { MarketplaceContext } from '@/lib/supabase/server'
import type {
  Agreement,
  Offer,
  OfferStatus,
  OfferEvent,
  OfferTerms,
  SharedAgreement,
} from '@/types/offer'

type Row = {
  linked_order_id?: string | null
  accept_block_reason?: string | null
  id: string
  protocol_version: number
  conversation_id: string
  listing_id: string
  buyer_origin_id: string
  seller_origin_id: string
  sender_user_id: string
  recipient_user_id: string
  status: string
  created_at: string
  updated_at: string
  item_amount_cents: number
  listing_price_cents_snapshot: number
  currency: string
  seller_note: string | null
  offer_terms: Record<string, unknown> | null
  listing_updated_at_at_offer: string | null
  replacement_request_id: string | null
  replaced_at: string | null
  withdrawn_at: string | null
  withdrawn_by: string | null
  withdrawal_note: string | null
  can_withdraw?: boolean
  shared_agreement?: SharedAgreement
  changed_fields?: string[]
  mutation_kind?: 'counter' | 'create' | 'revise'
}
function deliveryArea(value: unknown) {
  if (value === undefined) return undefined
  const area = value as Record<string, unknown>
  if (
    !area ||
    area.country_code !== 'CA' ||
    typeof area.province_code !== 'string' ||
    typeof area.city_label !== 'string' ||
    typeof area.postal_prefix !== 'string'
  )
    throw new ListingApiError('Invalid Delivery area.', 503)
  return {
    countryCode: 'CA' as const,
    provinceCode: area.province_code,
    cityLabel: area.city_label,
    postalPrefix: area.postal_prefix,
  }
}
function validatePaymentMode(v: Record<string, unknown>) {
  if (
    (v.payment_mode !== undefined &&
      !['uu_pay', 'external'].includes(String(v.payment_mode))) ||
    (v.payment_mode_version !== undefined && v.payment_mode_version !== 1) ||
    (v.payment_mode === 'external' && v.fulfillment !== 'on_campus')
  )
    throw new ListingApiError('Invalid payment mode.', 503)
}
export function mapTerms(
  row: Pick<Row, 'item_amount_cents' | 'offer_terms'>
): OfferTerms {
  const v = row.offer_terms
  if (
    !v ||
    !Number.isSafeInteger(v.item_amount_cents) ||
    Number(v.item_amount_cents) < 0 ||
    v.item_amount_cents !== Number(row.item_amount_cents) ||
    (v.note !== undefined && typeof v.note !== 'string')
  )
    throw new ListingApiError('Offer terms unavailable.', 503)
  validatePaymentMode(v)
  const common = {
    paymentMode: (v.payment_mode ?? 'uu_pay') as 'external' | 'uu_pay',
    paymentModeVersion: 1 as const,
    ...(v.payment_method === 'in_person' ||
    v.payment_method === 'interac_etransfer' ||
    v.payment_method === 'uu_pay'
      ? {
          paymentMethod: v.payment_method as
            | 'in_person'
            | 'interac_etransfer'
            | 'uu_pay',
        }
      : {}),
    itemAmountCents: Number(v.item_amount_cents),
    currency: 'CAD' as const,
    note: String(v.note || ''),
  }
  if (
    v.fulfillment === 'on_campus' &&
    typeof v.meetup_location === 'string' &&
    validMeetingReference(v.meetup_location_provider, v.meetup_place_id) &&
    typeof v.scheduled_at === 'string' &&
    Number.isFinite(Date.parse(v.scheduled_at))
  )
    return {
      ...common,
      fulfillment: 'on_campus',
      meetupLocation: v.meetup_location,
      ...(typeof v.meeting_location_detail === 'string' &&
      v.meeting_location_detail.trim() &&
      v.meeting_location_detail.length <= 100
        ? { meetingLocationDetail: v.meeting_location_detail }
        : {}),
      ...(v.meetup_location_provider === 'google'
        ? {
            meetupLocationProvider: 'google',
            meetupPlaceId: v.meetup_place_id as string,
          }
        : {}),
      scheduledAt: v.scheduled_at,
    }
  if (
    v.fulfillment === 'delivery' &&
    Number.isSafeInteger(v.delivery_fee_cents) &&
    Number(v.delivery_fee_cents) >= 0 &&
    ['seller_delivery', 'courier'].includes(String(v.delivery_method))
  ) {
    const area = deliveryArea(v.delivery_area)
    const hasDates = v.dispatch_date !== undefined || v.estimated_arrival_date !== undefined
    if (hasDates && (!validDeliveryDate(v.dispatch_date) || !validDeliveryDate(v.estimated_arrival_date) || v.estimated_arrival_date < v.dispatch_date)) throw new ListingApiError('Invalid delivery dates.', 503)
    return {
      ...common,
      fulfillment: 'delivery',
      deliveryFeeCents: Number(v.delivery_fee_cents),
      deliveryMethod: v.delivery_method as 'courier' | 'seller_delivery',
      ...(validDeliveryDate(v.dispatch_date) && validDeliveryDate(v.estimated_arrival_date) ? { dispatchDate: v.dispatch_date, estimatedArrivalDate: v.estimated_arrival_date } : {}),
      ...(area && {
        deliveryArea: area,
      }),
    }
  }
  throw new ListingApiError('Invalid Offer terms.', 503)
}
export function mapOffer(row: Row, viewer: string): Offer {
  const statuses: Record<string, OfferStatus> = {
    active: 'Active',
    superseded: 'Replaced',
    accepted: 'Accepted',
    withdrawn: 'Withdrawn',
    expired: 'Expired',
    closed: 'Closed',
    declined: 'Declined',
  }
  if (
    row.protocol_version !== 2 ||
    !statuses[row.status] ||
    row.currency !== 'CAD' ||
    !Number.isSafeInteger(Number(row.item_amount_cents)) ||
    !Number.isSafeInteger(row.listing_price_cents_snapshot) ||
    row.listing_price_cents_snapshot < 0
  )
    throw new ListingApiError('Invalid Offer response.', 503)
  return {
    id: row.id,
    protocolVersion: 2,
    conversationId: row.conversation_id,
    listingId: row.listing_id,
    buyerId: row.buyer_origin_id,
    sellerId: row.seller_origin_id,
    senderId: row.sender_user_id,
    recipientId: row.recipient_user_id,
    status: statuses[row.status],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    terms: mapTerms(row),
    askingPriceCents: row.listing_price_cents_snapshot,
    listingUpdatedAtAtOffer: row.listing_updated_at_at_offer,
    linkedOrderId: row.linked_order_id || null,
    canAccept:
      row.status === 'active' &&
      row.recipient_user_id === viewer &&
      row.accept_block_reason === null,
    acceptBlockReason: row.accept_block_reason ?? null,
    replacementOfferId: row.replacement_request_id,
    replacedAt: row.replaced_at,
    withdrawnAt: row.withdrawn_at,
    withdrawnBy: row.withdrawn_by,
    withdrawalNote: row.withdrawal_note,
    canWithdraw:
      row.status === 'active' &&
      row.sender_user_id === viewer &&
      (row.can_withdraw ?? Date.now() < Date.parse(row.created_at) + 300000),
    ...(row.shared_agreement && {
      sharedAgreement: {
        buyerConfirmedAt: row.shared_agreement.buyerConfirmedAt ?? null,
        sellerConfirmedAt: row.shared_agreement.sellerConfirmedAt ?? null,
        buyerReady: row.shared_agreement.buyerReady === true,
        sellerReady: row.shared_agreement.sellerReady === true,
        ...(typeof row.shared_agreement.deliveryAddressReady === 'boolean' && { deliveryAddressReady: row.shared_agreement.deliveryAddressReady }),
        blockReason: row.shared_agreement.blockReason ?? null,
      },
    }),
    changedFields: Array.from(new Set(row.changed_fields ?? [])),
    mutationKind: row.mutation_kind ?? 'create',
  }
}
function acceptError(reason: string) {
  if (reason === 'listing_changed')
    return 'Listing changed since this offer. Review the updated listing and send a new offer.'
  if (reason === 'asking_price_lower')
    return 'The current asking price is lower than this offer. Send a new offer.'
  return 'This offer or listing is no longer available. Refresh to review.'
}
export function createOffersService(context: MarketplaceContext) {
  requireOrderRequestEnvironment()
  const client = createMarketplaceClient(context)
  async function call(
    name: string,
    params: Record<string, unknown>,
    operation = 'load Offers'
  ) {
    const user = await requireMarketplaceUser(client)
    const { data, error } = await client.rpc(name, params)
    if (error) {
      // Keep enough context to diagnose an RPC mismatch without logging an
      // offer ID, session, payment data, or the database error detail.
      console.error('marketplace_offer_rpc_failed', {
        operation: name,
        code: error.code || 'unknown',
      })
      if (error.code === 'P0001' && error.message === sellerPayoutNotReady)
        throw new SellerPayoutNotReadyError('Offer')
      let status = 503
      if (error.code === '42501') status = 403
      else if (error.code === '23505') status = 409
      else if (
        ['23514', '22P02', '22003', '22007', '22008'].includes(error.code || '')
      )
        status = 400
      const messages: Record<number, string> = {
        409: 'The proposal changed or the submission was already used. Refresh and review.',
        403: 'Offer not accessible for this account.',
        400: 'Check the Offer price and fulfillment terms.',
        503: `Unable to ${operation}. Please retry.`,
      }
      throw new ListingApiError(
        ['listing_changed', 'asking_price_lower'].includes(error.message)
          ? acceptError(error.message)
          : messages[status],
        status
      )
    }
    return { data, viewer: user.id }
  }
  return {
    async ownDeliveryAddress(id: unknown) {
      const { data } = await call('marketplace_offer_own_delivery_address', { p_offer_id: messageUuid(id) })
      return data
    },
    async saveDeliveryAddress(id: unknown, body: Record<string, unknown>) {
      const offerId = messageUuid(id)
      const user = await requireMarketplaceUser(client)
      // Authenticated buyer-only read first; a seller/outsider cannot invoke the provider write.
      await call('marketplace_offer_own_delivery_address', { p_offer_id: offerId })
      const selection = await verifyDeliverySelection(body.deliverySelection, user.id)
      const result = await createTrustedFinancialClient().rpc('marketplace_set_offer_delivery_address', {
        p_actor: user.id, p_offer_id: offerId, p_place_id: selection.placeId, p_address: privateAddress(selection),
      })
      if (result.error) throw new ListingApiError('Address must match the current Offer delivery area. Refresh and review.', 409)
      return { saved: true }
    },
    async context(listingId: unknown) {
      const { data } = await call('marketplace_listing_offer_context', {
        p_listing_id: messageUuid(listingId),
      })
      return data as {
        activeOfferId: string | null
        orderId: string | null
        hasHistory: boolean
        available: boolean
      }
    },
    async accept(id: unknown, body: Record<string, unknown>) {
      const offerId = messageUuid(id)
      const commandId = messageUuid(body.clientActionId)
      const preflight = await call(
        'marketplace_offer_accept_preflight',
        {
          p_offer_id: offerId,
          p_client_action_id: commandId,
        },
        'confirm this Offer acceptance'
      )
      if (preflight.data.errorCode)
        throw new ListingApiError(acceptError(preflight.data.errorCode), 409)
      // Replay returns the original result before payout recheck/media work.
      if (preflight.data.orderId) {
        const { data } = await call(
          'marketplace_order_detail',
          { p_order_id: preflight.data.orderId },
          'recover the accepted Order'
        )
        return {
          orderId: data.order.id,
          buyerId: data.order.buyer_id,
          sellerId: data.order.seller_id,
        }
      }
      const batch = await prepareOrderSnapshotMedia(client, offerId, commandId)
      const { data } = await call(
        'marketplace_accept_offer',
        {
          p_offer_id: offerId,
          p_client_action_id: commandId,
          p_media_batch: batch.id,
        },
        'accept this Offer'
      )
      return {
        orderId: data.id,
        buyerId: data.buyer_id,
        sellerId: data.seller_id,
      }
    },
    async confirm(id: unknown, body: Record<string, unknown>): Promise<{ orderId: string | null }> {
      const offerId = messageUuid(id)
      const commandId = messageUuid(body.clientActionId)
      const { data } = await call('marketplace_confirm_offer_agreement', {
        p_offer_id: offerId,
      }, 'confirm Agreement')
      if (data.orderId) return { orderId: data.orderId }
      if (!data.readyToFinalize) return { orderId: null }
      const result = await this.accept(offerId, { clientActionId: commandId })
      return { orderId: result.orderId }
    },
    async history(conversationId: unknown) {
      const { data, viewer } = await call('marketplace_offer_history', {
        p_conversation_id: messageUuid(conversationId),
      })
      return {
        offers: data.offers.map((row: Row) => mapOffer(row, viewer)),
        agreements: (data.agreements || []).map(
          (value: {
            id: string
            offer_id: string
            created_at: string
            status: Agreement['status']
            listing_title: string
            buyer_confirmed_at?: string | null
            seller_confirmed_at?: string | null
            buyer_id: string
            seller_id: string
            terms: Record<string, unknown>
          }): Agreement => ({
            id: value.id,
            offerId: value.offer_id,
            createdAt: value.created_at,
            status: value.status,
            listingTitle: value.listing_title,
            buyerConfirmedAt: value.buyer_confirmed_at ?? null,
            sellerConfirmedAt: value.seller_confirmed_at ?? null,
            buyerId: value.buyer_id,
            sellerId: value.seller_id,
            terms: mapTerms({
              item_amount_cents: Number(value.terms.item_amount_cents),
              offer_terms: value.terms,
            }),
          })
        ),
        events: data.events.map(
          (event: {
            id: string
            request_id: string
            conversation_id: string
            actor_id: string | null
            actor_role: 'buyer' | 'seller' | 'system'
            event_type: OfferEvent['type']
            created_at: string
          }): OfferEvent => ({
            id: event.id,
            offerId: event.request_id,
            conversationId: event.conversation_id,
            actorId: event.actor_id,
            actorRole: event.actor_role,
            type: event.event_type,
            createdAt: event.created_at,
          })
        ),
      }
    },
    async mutate(
      action: 'create' | 'deny' | 'withdraw',
      id: unknown,
      body: Record<string, unknown>
    ) {
      const params =
        action === 'create'
          ? {
              p_conversation_id: messageUuid(body.conversationId),
              p_terms: body.terms,
              p_client_action_id: messageUuid(body.clientActionId),
              p_comparison_offer_id: body.comparisonOfferId
                ? messageUuid(body.comparisonOfferId)
                : null,
              p_kind: body.kind ?? 'create',
            }
          : {
              p_offer_id: messageUuid(id),
              p_client_action_id: messageUuid(body.clientActionId),
              ...(action === 'withdraw' ? { p_note: body.note ?? null } : {}),
            }
      if (action === 'create' && body.terms && typeof body.terms === 'object' && !Array.isArray(body.terms)) {
        const terms = body.terms as Record<string, unknown>
        if (terms.fulfillment === 'on_campus') {
          if (body.deliverySelection !== undefined) throw new ListingApiError('Meeting cannot include a private delivery address.')
          const user = await requireMarketplaceUser(client)
          await verifyMeetingSelection(terms, user.id)
          const staged = await createTrustedFinancialClient().rpc('marketplace_stage_offer_meeting_place', {
            p_actor: user.id, p_conversation_id: messageUuid(body.conversationId), p_command_id: messageUuid(body.clientActionId), p_terms: terms,
          })
          if (staged.error) throw new ListingApiError('Unable to verify the meeting location for this Offer. Refresh and retry.', 409)
        }
      }
      if (action === 'create' && body.deliverySelection !== undefined) {
        const user = await requireMarketplaceUser(client)
        const selection = await verifyDeliverySelection(body.deliverySelection, user.id)
        const staged = await createTrustedFinancialClient().rpc('marketplace_stage_offer_delivery_address', {
          p_actor: user.id, p_conversation_id: messageUuid(body.conversationId), p_command_id: messageUuid(body.clientActionId),
          p_terms: body.terms, p_place_id: selection.placeId, p_address: privateAddress(selection),
        })
        if (staged.error) throw new ListingApiError('Unable to verify the address for this Offer. Check your delivery area and retry.', 409)
      }
      const { data, viewer } = await call(
        `marketplace_${action === 'create' ? 'submit' : action}_offer`,
        params
      )
      return mapOffer(data, viewer)
    },
  }
}
