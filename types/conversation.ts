import type { Listing } from './listing'

export type ConversationListingProvenance =
  | { channel: 'resale' }
  | { channel: 'shop'; shopName: string }

/** Historical context is deliberately smaller than a live Marketplace Listing. */
export type ChatListing = {
  provenance?: ConversationListingProvenance
  id: string
  liveId: string | null
  title: string
  price: number
  currency: 'CAD'
  category: string
  photoUrls: string[]
  availability:
    | 'available'
    | 'deleted'
    | 'pending'
    | 'reserved'
    | 'sold'
    | 'moderated'
    | 'unavailable'
  live?: Listing
}

export type ChatShop = {
  id: string
  name: string
  username: string
  logoUrl: string
}

type ConversationBase = {
  id: string
  role: 'buying' | 'selling'
  person: {
    id: string
    name: string
    avatar?: string
    uwoEmailVerified?: boolean
  }
  lastMessage: string
  createdAt: string
  lastMessageAt: string | null
  activityAt: string
  lastMessageSequence: number
  lastReadSequence: number
  unreadCount: number
  time?: string
  imageSendingEnabled?: boolean
}

export type ListingConversation = ConversationBase & {
  subject: { kind: 'listing'; listing: ChatListing }
}

export type ShopConversation = ConversationBase & {
  subject: { kind: 'shop'; shop: ChatShop }
}

export type Conversation = ListingConversation | ShopConversation
