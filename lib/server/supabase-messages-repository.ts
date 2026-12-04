import { conversationProvenance } from '@/lib/conversation-provenance'
import { ListingApiError } from '@/lib/listing-validation'
import { imageSendingEnabled } from '@/lib/server/chat-image-storage'
import { requireMarketplaceUser } from '@/lib/server/marketplace-auth'
import { getPublicShopListing } from '@/lib/server/public-shop'
import {
  signMessageImages,
  imagePresentation,
} from '@/lib/server/message-image-service'
import {
  messageUuid,
  requireMessagesEnvironment,
} from '@/lib/server/messages-environment'
import { requireOrderRequestEnvironment } from '@/lib/server/order-request-service'
import { mapListing } from '@/lib/supabase/listing-mapper'
import type { ListingRow } from '@/lib/supabase/listing-mapper'
import type { MarketplaceContext } from '@/lib/supabase/server'
import { createMarketplaceClient } from '@/lib/supabase/server'
import type { Conversation, ChatShop } from '@/types/conversation'
import type { Message, TextMessage } from '@/types/message'

export {
  messageUuid,
  requireMessagesEnvironment,
} from '@/lib/server/messages-environment'
function imagePreview(count: number) {
  return count === 1 ? 'Photo' : `${count} photos`
}
function messagePreview(row?: MessageRow) {
  if (row?.origin === 'marketplace_auto_reply') return 'Automatic reply'
  if (row?.withdrawn_at) return 'Message withdrawn'
  if (row?.type === 'IMAGE') return imagePreview(row.image_count || 0)
  return row?.content || ''
}
function checked(error: { code?: string } | null) {
  if (!error) return
  if (error.code === '42501')
    throw new ListingApiError(
      'Conversation not accessible or account not eligible.',
      403
    )
  if (error.code === '23505')
    throw new ListingApiError(
      'This submission ID was already used for different text.',
      409
    )
  if (['23514', '22P02', '22001', 'P0001'].includes(error.code || ''))
    throw new ListingApiError(
      'Message or listing did not pass validation. Contact another seller’s published available listing; send 1–2000 characters of text.'
    )
  throw new ListingApiError(
    'Messages is temporarily unavailable. Please retry.',
    503
  )
}
export function conversationCursor(cursor: string): { at: string; id: string } {
  let boundary: unknown
  try {
    boundary = JSON.parse(Buffer.from(cursor, 'base64url').toString())
  } catch {
    throw new ListingApiError('Invalid conversation cursor.')
  }
  if (!boundary || typeof boundary !== 'object' || Array.isArray(boundary))
    throw new ListingApiError('Invalid conversation cursor.')
  const values = boundary as { at?: unknown; id?: unknown }
  const id = messageUuid(values.id)
  if (
    typeof values.at !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})$/.test(values.at) ||
    !Number.isFinite(Date.parse(values.at))
  )
    throw new ListingApiError('Invalid activity cursor.')
  return { at: values.at, id }
}

type Row = {
  subject_kind?: 'listing' | 'shop' | null
  shop_id?: string | null
  shop_username_snapshot?: string | null
  listing_channel_snapshot?: string | null
  shop_name_snapshot?: string | null
  id: string
  buyer_id: string | null
  seller_id: string | null
  listing_id: string | null
  listing_origin_id: string | null
  listing_title_snapshot: string | null
  listing_price_cents_snapshot: number | null
  listing_currency_snapshot: 'CAD' | null
  listing_category_snapshot: string | null
  created_at: string
  last_message_at: string | null
  activity_at: string
  last_message_sequence: number
  buyer_last_read_sequence: number
  seller_last_read_sequence: number
}
type MessageRow = {
  id: string
  conversation_id: string
  sender_id: string
  type: 'IMAGE' | 'TEXT'
  content: string | null
  image_count?: number
  created_at: string
  sequence: number
  client_message_id: string
  withdrawn_at?: string | null
  origin?: Message['origin']
}
function message(row: MessageRow): TextMessage {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    senderId: row.sender_id,
    type: 'TEXT',
    content: row.content || '',
    createdAt: row.created_at,
    sequence: Number(row.sequence),
    clientMessageId: row.client_message_id,
    origin: row.origin || 'user',
  }
}

export function createSupabaseMessagesRepository(context: MarketplaceContext) {
  requireMessagesEnvironment()
  const client = createMarketplaceClient(context)
  let authentication: ReturnType<typeof requireMarketplaceUser> | undefined
  const actor = () => {
    if (!authentication) authentication = requireMarketplaceUser(client)
    return authentication
  }
  async function liveListing(id: string, channel?: string | null) {
    if (channel === 'shop') {
      const result = await getPublicShopListing(client, id)
      if (result.state === 'unavailable')
        throw new ListingApiError('This shop is temporarily unavailable.', 503)
      return result.state === 'available' ? result.listing : null
    }
    const { data, error } = await client
      .from('listings')
      .select(
        '*,profiles!listings_seller_id_fkey(id,display_name),listing_images(id,path,slot,ready,storage_bucket)'
      )
      .eq('id', id)
      .not('published_at', 'is', null)
      .maybeSingle()
    checked(error)
    return data
      ? mapListing(
          data as unknown as ListingRow,
          (path) =>
            client.storage.from('listing-images').getPublicUrl(path).data
              .publicUrl
        )
      : null
  }
  async function row(id: string) {
    await actor()
    const { data, error } = await client
      .from('conversations')
      .select('*')
      .eq('id', messageUuid(id))
      .maybeSingle()
    checked(error)
    if (!data) throw new ListingApiError('Conversation not found.', 404)
    return data as Row
  }
  async function dto(source: Row): Promise<Conversation> {
    const user = await actor()
    const role: Conversation['role'] =
      source.buyer_id === user.id ? 'buying' : 'selling'
    const counterpart = role === 'buying' ? source.seller_id : source.buyer_id
    const watermark = Number(
      role === 'buying'
        ? source.buyer_last_read_sequence
        : source.seller_last_read_sequence
    )
    const [profile, latest, unread, live] = await Promise.all([
      counterpart
        ? client
            .from('profiles')
            .select('id,display_name,uwo_email_verified,avatar_path')
            .eq('id', counterpart)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      client
        .from('messages')
        .select('*')
        .eq('conversation_id', source.id)
        .order('sequence', { ascending: false })
        .limit(1),
      client
        .from('messages')
        .select('id', { count: 'exact', head: true })
        .eq('conversation_id', source.id)
        .gt('sequence', watermark)
        .neq('origin', 'marketplace_auto_reply')
        .neq('sender_id', user.id),
      source.listing_id
        ? liveListing(source.listing_id, source.listing_channel_snapshot)
        : Promise.resolve(null),
    ])
    checked(profile.error)
    checked(latest.error)
    checked(unread.error)
    const base = {
      id: source.id,
      role,
      person: {
        id: counterpart || 'former-member',
        name: profile.data?.display_name || 'Former member',
        ...(profile.data?.avatar_path && profile.data.id
          ? { avatar: `/api/profile/avatar/${encodeURIComponent(profile.data.id)}` }
          : {}),
        ...(profile.data?.uwo_email_verified === true
          ? { uwoEmailVerified: true }
          : {}),
      },
      lastMessage: messagePreview(latest.data?.[0]),
      imageSendingEnabled: imageSendingEnabled(),
      createdAt: source.created_at,
      lastMessageAt: source.last_message_at,
      activityAt: source.activity_at,
      lastMessageSequence: Number(source.last_message_sequence),
      lastReadSequence: watermark,
      unreadCount: unread.count || 0,
    }
    if (source.subject_kind === 'shop') {
      if (
        !source.shop_id ||
        !source.shop_name_snapshot ||
        !source.shop_username_snapshot
      )
        throw new ListingApiError('Shop conversation data is unavailable.', 503)
      const shop: ChatShop = {
        id: source.shop_id,
        name: source.shop_name_snapshot,
        username: source.shop_username_snapshot,
        logoUrl: `/api/shop/logo-image/${encodeURIComponent(
          source.shop_username_snapshot
        )}`,
      }
      return { ...base, subject: { kind: 'shop', shop } }
    }
    if (
      !source.listing_origin_id ||
      !source.listing_title_snapshot ||
      source.listing_price_cents_snapshot === null ||
      !source.listing_currency_snapshot ||
      !source.listing_category_snapshot
    )
      throw new ListingApiError(
        'Listing conversation data is unavailable.',
        503
      )
    return {
      ...base,
      subject: {
        kind: 'listing',
        listing: {
          provenance: conversationProvenance(
            source.listing_channel_snapshot,
            source.shop_name_snapshot
          ),
          id: source.listing_origin_id,
          liveId: source.listing_id,
          title: source.listing_title_snapshot,
          price: Number(source.listing_price_cents_snapshot),
          currency: source.listing_currency_snapshot,
          category: source.listing_category_snapshot,
          photoUrls: live?.photoUrls || [],
          availability: !source.listing_id
            ? 'deleted'
            : live?.status || 'unavailable',
          ...(live ? { live } : {}),
        },
      },
    }
  }
  async function present(rows: MessageRow[]): Promise<Message[]> {
    const user = await actor()
    const images = await signMessageImages(
      client,
      rows
        .filter((item) => item.type === 'IMAGE' && !item.withdrawn_at)
        .map((item) => item.id)
    )
    return rows.map((item) => {
      const withdrawal = {
        withdrawnAt: item.withdrawn_at || null,
        canWithdraw:
          process.env.APP_ENV === 'uu' &&
          !item.withdrawn_at &&
          item.origin !== 'marketplace_auto_reply' &&
          item.sender_id === user.id &&
          Date.now() < Date.parse(item.created_at) + 300000,
      }
      if (item.type === 'TEXT') return { ...message(item), ...withdrawal }
      const attachments = images
        .filter((image) => image.messageId === item.id)
        .map(imagePresentation)
      if (!item.withdrawn_at && attachments.length !== item.image_count)
        throw new ListingApiError(
          'Unable to load complete private photos. Please retry.',
          503
        )
      return {
        id: item.id,
        conversationId: item.conversation_id,
        senderId: item.sender_id,
        createdAt: item.created_at,
        sequence: Number(item.sequence),
        clientMessageId: item.client_message_id,
        type: 'IMAGE',
        images: attachments,
        ...withdrawal,
      }
    })
  }
  return {
    present,
    authorize: actor,
    async withdraw(messageId: unknown) {
      requireOrderRequestEnvironment()
      await actor()
      const { data, error } = await client.rpc('marketplace_withdraw_message', {
        p_message_id: messageUuid(messageId),
      })
      if (error?.code === '23505')
        throw new ListingApiError(
          'The message is no longer withdrawable. Refresh to review.',
          409
        )
      checked(error)
      return (await present([data as MessageRow]))[0]
    },
    async list(role: string, cursor?: string) {
      if (!['buying', 'selling'].includes(role))
        throw new ListingApiError('Choose Buying or Selling.')
      const user = await actor()
      let query = client
        .from('conversations')
        .select('*')
        .eq(role === 'buying' ? 'buyer_id' : 'seller_id', user.id)
        .order('activity_at', { ascending: false })
        .order('id', { ascending: true })
        .limit(51)
      if (cursor) {
        const boundary = conversationCursor(cursor)
        query = query.or(
          `activity_at.lt.${boundary.at},and(activity_at.eq.${boundary.at},id.gt.${boundary.id})`
        )
      }
      const { data, error } = await query
      checked(error)
      const rows = (data || []) as Row[]
      const page = rows.slice(0, 50)
      const last = page[page.length - 1]
      return {
        conversations: await Promise.all(page.map(dto)),
        nextCursor:
          rows.length > 50
            ? Buffer.from(
                JSON.stringify({ at: last.activity_at, id: last.id })
              ).toString('base64url')
            : null,
      }
    },
    async detail(id: string) {
      return dto(await row(id))
    },
    async history(id: string, before?: number) {
      await row(id)
      if (before !== undefined && (!Number.isSafeInteger(before) || before < 1))
        throw new ListingApiError('Invalid message cursor.')
      let query = client
        .from('messages')
        .select('*')
        .eq('conversation_id', id)
        .order('sequence', { ascending: false })
        .limit(51)
      if (before !== undefined) query = query.lt('sequence', before)
      const { data, error } = await query
      checked(error)
      const rows = (data || []) as MessageRow[]
      const page = rows.slice(0, 50)
      return {
        messages: await present(page.reverse()),
        nextBefore: rows.length > 50 ? Number(page[0].sequence) : null,
      }
    },
    async findOrCreate(listingId: unknown, contactSeller = false) {
      const user = await actor()
      const id = messageUuid(listingId)
      // Resume only this authenticated Buyer's existing, RLS-visible thread.
      // New threads still use the RPC's published/available Listing checks.
      const existing = await client
        .from('conversations')
        .select('*')
        .eq('listing_origin_id', id)
        .eq('buyer_id', user.id)
        .maybeSingle()
      checked(existing.error)
      if (existing.data) return dto(existing.data as Row)
      const { data, error } = await client.rpc(
        contactSeller
          ? 'marketplace_contact_seller'
          : 'marketplace_find_or_create_conversation',
        {
          p_listing_id: id,
        }
      )
      checked(error)
      return dto(data as Row)
    },
    async findOrCreateShop(shopId: unknown) {
      await actor()
      const id = messageUuid(shopId)
      // The Shop RPC owns eligibility, self-contact rejection, and reuse.
      // Participant RLS alone also exposes incoming threads to the Shop owner.
      const { data, error } = await client.rpc(
        'marketplace_find_or_create_shop_conversation',
        { p_shop_id: id }
      )
      if (error?.code === '23514')
        throw new ListingApiError('Choose another publicly available Shop.')
      checked(error)
      return dto(data as Row)
    },
    async send(
      id: string,
      input: {
        type?: unknown
        content?: unknown
        clientMessageId?: unknown
        senderId?: unknown
      }
    ) {
      await row(id)
      if (input.type !== 'TEXT' || input.senderId !== undefined)
        throw new ListingApiError(
          'Only authenticated TEXT submissions are supported.'
        )
      if (
        typeof input.content !== 'string' ||
        !input.content.trim() ||
        Array.from(input.content.trim()).length > 2000
      )
        throw new ListingApiError('Send 1–2000 characters of nonblank text.')
      const { data, error } = await client.rpc('marketplace_send_text', {
        p_conversation_id: id,
        p_client_message_id: messageUuid(input.clientMessageId),
        p_content: input.content,
      })
      checked(error)
      return message(data as MessageRow)
    },
    async read(id: string, through: unknown) {
      await row(id)
      if (
        typeof through !== 'number' ||
        !Number.isSafeInteger(through) ||
        through < 0
      )
        throw new ListingApiError(
          'Read through a valid rendered message sequence.'
        )
      const { data, error } = await client.rpc(
        'marketplace_mark_conversation_read',
        { p_conversation_id: id, p_through_sequence: through }
      )
      checked(error)
      return {
        conversationId: data.conversation_id as string,
        lastReadSequence: Number(data.last_read_sequence),
        unreadCount: Number(data.unread_count),
      }
    },
  }
}
