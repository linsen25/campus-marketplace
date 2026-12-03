import { useCallback, useEffect, useRef, useState } from 'react'

import { ArrowDownWideNarrow, ChevronDown, ListFilter, Search } from 'lucide-react'
import FilterInteraction from '@/components/filter-interaction'
import toolbarStyles from '@/components/shops/shop-favorites.module.css'
import { listingCategories, listingSorts } from '@/lib/listing-metadata'
import type { ListingCategory, ListingSort } from '@/types/listing'

import { useContentReveal } from '@/components/ui/content-reveal'
import { ListingSkeletonGrid } from '@/components/ui/workspace-skeletons'
import ShiningButton from '@/components/animata/button/shining-button'
import { getFavoriteListings } from '@/lib/favorites-api'
import type { Listing, ListingChannel } from '@/types/listing'

import actionStyles from './card-actions.module.css'
import { ContentStateError } from './content-state-error'
import favoritesStyles from './favorites.module.css'
import styles from './listing-workspace.module.css'
import { PublishedListingCard } from './published-listing-card'
import { WorkspaceEmpty } from './workspace-empty'

export function Favorites({ channel }: { channel?: ListingChannel }) {
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [category, setCategory] = useState<ListingCategory | ''>('')
  const [sort, setSort] = useState<ListingSort>('newest')
  const [menu, setMenu] = useState<'category' | 'sort' | null>(null)
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 250)
    return () => window.clearTimeout(timer)
  }, [search])
  if (channel !== 'resale') return <FavoriteResults channel={channel} />
  return <section aria-label="Resale Favorites" className={styles.workspace}>
    <div className={`${toolbarStyles.favoritesToolbar} ${favoritesStyles.resaleToolbar}`}>
      <div className={toolbarStyles.searchWrap}>
        <label className={toolbarStyles.favoritesSearch} data-favorites-search={true}>
          <Search size={18} aria-hidden="true" />
          <input type="search" maxLength={200} value={search} onChange={e => setSearch(e.target.value)} placeholder="Search favorites..." aria-label="Search saved resale listings" />
        </label>
      </div>
      <div className={toolbarStyles.controlRow}>
        <FilterInteraction label="Category" mobileLabel="" options={[{value:'',label:'All Categories'},...listingCategories]} value={category} isOpen={menu === 'category'} onOpenChange={open => setMenu(open ? 'category' : null)} onChange={value => setCategory(value as ListingCategory | '')} triggerClassName={toolbarStyles.favoriteDropdown} hasChevron={true} triggerContent={<><ListFilter size={18} aria-hidden="true" /><span>{category || 'Category'}</span><ChevronDown size={14} aria-hidden="true" /></>} />
        <FilterInteraction label="Sort" options={listingSorts} value={sort} isOpen={menu === 'sort'} onOpenChange={open => setMenu(open ? 'sort' : null)} onChange={value => setSort(value as ListingSort)} triggerClassName={toolbarStyles.favoriteDropdown} hasChevron={true} triggerContent={<><ArrowDownWideNarrow size={18} aria-hidden="true" /><span>{listingSorts.find(option => option.value === sort)?.label || 'Newest'}</span><ChevronDown size={14} aria-hidden="true" /></>} />
      </div>
    </div>
    <FavoriteResults key={JSON.stringify([debouncedSearch,category,sort])} channel={channel} search={debouncedSearch} category={category || undefined} sort={sort} />
  </section>
}

function FavoriteResults({ channel, search, category, sort = 'newest' }: { channel?: ListingChannel; search?: string; category?: ListingCategory; sort?: ListingSort }) {
  const [items, setItems] = useState<Listing[]>([])
  const [page, setPage] = useState(1)
  const [hasNext, setHasNext] = useState(false)
  const [loading, setLoading] = useState(true)
  const reveal = useContentReveal(loading)
  const [error, setError] = useState('')
  const version = useRef(0)
  const unfavoritedInView = useRef(new Set<string>())

  const load = useCallback(async () => {
    const request = ++version.current
    setError('')
    try {
      const result = await getFavoriteListings({
        channel,
        ...(search ? { search } : {}),
        ...(category ? { category } : {}),
        sort,
        page,
        pageSize: 20,
      })
      if (request !== version.current) return

      const incoming = result.filter(
        (item) => item.publishedAt && item.status === 'available'
      )

      setItems((current) => {
        const incomingById = new Map(incoming.map((item) => [item.id, item]))

        const retained = current.filter(
          (item) =>
            unfavoritedInView.current.has(item.id) && !incomingById.has(item.id)
        )

        return [...incoming, ...retained]
      })

      setHasNext(result.length === 20)
    } catch (reason) {
      if (request === version.current) {
        setError(
          reason instanceof Error ? reason.message : 'Unable to load favorites.'
        )
      }
    } finally {
      if (request === version.current) setLoading(false)
    }
  }, [page, channel, search, category, sort])
  useEffect(() => {
    unfavoritedInView.current.clear()
    setLoading(true)
    setItems([])
    load()
    const refresh = () => {
      if (document.visibilityState === 'visible') load()
    }
    window.addEventListener('focus', refresh)
    window.addEventListener('marketplace-listings-changed', refresh)
    document.addEventListener('visibilitychange', refresh)
    const interval = setInterval(refresh, 30000)
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps -- Invalidate any in-flight request on cleanup.
      ++version.current
      clearInterval(interval)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('marketplace-listings-changed', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [load])
  return (
    <section
      aria-label={
        channel
          ? { shop: 'Shop Favorites', resale: 'Resale Favorites' }[channel]
          : 'Favorites'
      }
      className={`${styles.workspace} ${styles.favoritesWorkspace}`}
    >
      {loading && (
        <ListingSkeletonGrid
          className={`${styles.grid} ${favoritesStyles.grid}`}
        />
      )}
      {!loading && error && (
        <ContentStateError
          title="Unable to load favorites"
          variant={channel === 'shop' ? 'green' : 'purple'}
          className={reveal}
          onRetry={() => {
            setLoading(!items.length)
            load()
          }}
        >
          Couldn&apos;t load favorites.
        </ContentStateError>
      )}
      {!loading && !error && !items.length && (
        <WorkspaceEmpty className={reveal}>{search || category ? 'No favorites match your filters.' : 'No favorites yet.'}</WorkspaceEmpty>
      )}
      <div
        className={`${styles.grid} ${favoritesStyles.grid} ${reveal}`}
        hidden={loading || !items.length}
      >
        {items.map((listing) => (
          <article key={listing.id}>
            <PublishedListingCard
              listing={listing}
              initiallyFavorited={true}
              onUnfavorite={(id) => {
                unfavoritedInView.current.add(id)
              }}
            />
          </article>
        ))}
      </div>
      {(page > 1 || hasNext) && (
        <nav className={styles.actions} aria-label="Favorite pages">
          <span className={actionStyles.single}>
            <ShiningButton
              variant="red"
              desktopAppearance={true}
              disabled={page === 1 || loading}
              onClick={() => setPage((current) => current - 1)}
            >
              Previous
            </ShiningButton>
          </span>
          <span className={actionStyles.single}>
            <ShiningButton
              variant="red"
              desktopAppearance={true}
              disabled={!hasNext || loading}
              onClick={() => setPage((current) => current + 1)}
            >
              Next
            </ShiningButton>
          </span>
        </nav>
      )}
    </section>
  )
}
