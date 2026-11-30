'use client'

import cn from 'classnames'
import { ArrowLeft, ArrowRight, ChevronRight } from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import type { ReactNode } from 'react'
import { useState } from 'react'

import { Input } from '@/components/@ui/input/input'
import { ConversationChannelBadge } from '@/components/shops/shop-pro-badge'
import { ListingMedia } from '@/components/listings/listing-media'
import { UserAvatar } from '@/components/ui/user-avatar'
import type { Conversation } from '@/types/conversation'

import styles from './client-card.module.css'
import { ConversationListingProvenance } from './conversation-listing-provenance'

export type { Conversation } from '@/types/conversation'

/** Conversation-list indicator only; chat/profile avatars keep UserAvatar directly. */
function ConversationAvatar({ conversation }: { conversation: Conversation }) {
  return (
    <span className={styles.conversationAvatar}>
      <UserAvatar
        username={conversation.person.name}
        image={conversation.person.avatar}
      />
      {conversation.unreadCount > 0 && (
        <>
          <span
            className={styles.unreadDot}
            data-conversation-unread="true"
            aria-hidden="true"
          />
          <span className={styles.unreadLabel}>Unread messages</span>
        </>
      )}
    </span>
  )
}

export interface ClientCardProps {
  conversations: Conversation[]
  selectedId: string
  onSelect: (conversation: Conversation) => void
  children?: ReactNode
  className?: string
  mode?: 'Buying' | 'Selling'
}

export function ConversationList({
  conversations,
  selectedId,
  onSelect,
  dynamicArrow = false,
  expandedRows = false,
}: Pick<ClientCardProps, 'conversations' | 'onSelect' | 'selectedId'> & {
  expandedRows?: boolean
  dynamicArrow?: boolean
}) {
  return (
    <div className={styles.conversations} data-conversation-list="true">
      {conversations.map((conversation) => (
        <button
          type="button"
          key={conversation.id}
          className={cn(
            styles.conversation,
            expandedRows && styles.productRow,
            dynamicArrow && 'dynamic-arrow-row'
          )}
          data-conversation-channel={conversation.subject.kind === 'shop' ? 'shop' : conversation.subject.listing.provenance?.channel}
          data-conversation-id={conversation.id}
          aria-pressed={conversation.id === selectedId}
          onClick={() => onSelect(conversation)}
        >
          <span
            className={
              expandedRows ? styles.productThumbnail : styles.avatarSlot
            }
          >
            {expandedRows &&
            conversation.subject.kind === 'listing' &&
            conversation.subject.listing.photoUrls.length ? (
              <ListingMedia
                images={conversation.subject.listing.photoUrls.slice(0, 1)}
                alt={conversation.subject.listing.title}
              />
            ) : (
              <ConversationAvatar conversation={conversation} />
            )}
          </span>
          <span className={styles.rowText}>
            <strong>{conversation.person.name}</strong>
            <span>
              {conversation.subject.kind === 'listing'
                ? conversation.subject.listing.title
                : conversation.subject.shop.name}
            </span>
            {conversation.subject.kind === 'listing' ? (
              <ConversationListingProvenance
                provenance={conversation.subject.listing.provenance}
              />
            ) : (
              <small><ConversationChannelBadge channel="shop" /></small>
            )}
            <small>{conversation.lastMessage}</small>
          </span>
          {expandedRows && (
            <span className={styles.rowMeta}>
              {conversation.time && <time>{conversation.time}</time>}
              {conversation.unreadCount > 0 && (
                <span
                  className={styles.unreadCount}
                  aria-label={`${conversation.unreadCount} unread messages`}
                >
                  {conversation.unreadCount}
                </span>
              )}
            </span>
          )}
          {dynamicArrow && (
            <ArrowRight
              size={16}
              className="shining-button__arrow"
              aria-hidden="true"
            />
          )}
        </button>
      ))}
    </div>
  )
}

export function ClientCardBack({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className={styles.back} onClick={onClick}>
      <ArrowLeft size={14} />
      Go Back
    </button>
  )
}

/** Only the clipping region changes width; rows always have their final width. */
export function ClientCard({
  conversations,
  selectedId,
  onSelect,
  children,
  className,
  mode = 'Buying',
}: ClientCardProps) {
  const [isExpanded, setIsExpanded] = useState(false)
  const reduced = useReducedMotion()
  const [search, setSearch] = useState('')
  const query = search.trim().toLocaleLowerCase()
  const results = conversations.filter((conversation) =>
    [
      conversation.person.name,
      conversation.subject.kind === 'listing'
        ? conversation.subject.listing.title
        : conversation.subject.shop.name,
      conversation.lastMessage,
    ].some((text) => text.toLocaleLowerCase().includes(query))
  )
  return (
    <div
      className={cn(styles.wrapper, className)}
      data-client-card="true"
      data-contacts-expanded={isExpanded}
    >
      <motion.div
        className={styles.contactsRegion}
        data-contacts-region="true"
        initial={false}
        animate={{ width: isExpanded ? 'var(--contacts-expanded-width)' : 64 }}
        transition={
          reduced
            ? { duration: 0 }
            : { duration: 0.26, ease: [0.22, 1, 0.36, 1] }
        }
      >
        {!isExpanded && (
          <div className={styles.stack}>
            <button
              type="button"
              className={styles.counter}
              aria-label="Expand conversations"
              aria-expanded={false}
              onClick={() => setIsExpanded(true)}
            >
              <ChevronRight size={18} aria-hidden="true" />
            </button>
            {conversations.map((conversation) => (
              <button
                type="button"
                key={conversation.id}
                className={styles.avatarSlot}
                data-conversation-channel={conversation.subject.kind === 'shop' ? 'shop' : conversation.subject.listing.provenance?.channel}
          data-conversation-id={conversation.id}
                aria-label={`${conversation.person.name}: ${
                  conversation.subject.kind === 'listing'
                    ? conversation.subject.listing.title
                    : conversation.subject.shop.name
                }${conversation.unreadCount > 0 ? ', unread messages' : ''}`}
                aria-pressed={conversation.id === selectedId}
                onClick={() => onSelect(conversation)}
              >
                <ConversationAvatar conversation={conversation} />
              </button>
            ))}
          </div>
        )}
        <AnimatePresence>
          {isExpanded && (
            <motion.div
              className={styles.expanded}
              key="conversations"
              initial={{ opacity: reduced ? 1 : 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reduced ? 0 : 0.15 }}
            >
              <div className={styles.expandedInner}>
                <div className={styles.backRow}>
                  <strong>{mode}</strong>
                  <button
                    type="button"
                    className={styles.back}
                    aria-label="Collapse conversations"
                    aria-expanded={true}
                    onClick={() => setIsExpanded(false)}
                  >
                    <ArrowLeft size={18} aria-hidden="true" />
                  </button>
                </div>
                <Input
                  appearance="dark"
                  className={styles.search}
                  type="search"
                  aria-label="Search conversations"
                  placeholder="Search conversations..."
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
                <ConversationList
                  expandedRows={true}
                  conversations={results}
                  selectedId={selectedId}
                  onSelect={onSelect}
                />
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
      {children}
    </div>
  )
}

export default ClientCard
