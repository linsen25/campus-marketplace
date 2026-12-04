import { marketplaceRequest } from '@/lib/listings-api'
import type { Listing, ListingQuery } from '@/types/listing'
import type { FavoriteShopProducts } from '@/types/shop'

export type FavoritesQuery = Omit<ListingQuery, 'sort' | 'status'> & {
  place?: string
  sort?: ListingQuery['sort'] | 'price-asc' | 'price-desc'
}

export function favoriteListingQuery(query: FavoritesQuery): ListingQuery {
  let sort: ListingQuery['sort']
  if (query.sort === 'price-asc') sort = 'price-low'
  else if (query.sort === 'price-desc') sort = 'price-high'
  else sort = query.sort
  const { place, ...filters } = query
  return {
    ...filters,
    pickupArea: filters.pickupArea ?? place,
    sort,
    status: 'available',
  }
}

export async function getFavoriteListings(
  query: FavoritesQuery = {}
): Promise<Listing[]> {
  const params = new URLSearchParams()
  Object.entries(query).forEach(([key, value]) => {
    if (value !== undefined) params.set(key, String(value))
  })
  return marketplaceRequest(`/api/favorites?${params}`, 'GET')
}

export async function getFavoriteShopProducts(
  query: {
    page?: number
    pageSize?: number
    shopId?: string
    search?: string
    category?: string
    sort?: string
  } = {}
): Promise<FavoriteShopProducts> {
  const params = new URLSearchParams()
  if (query.page !== undefined) params.set('page', String(query.page))
  if (query.pageSize !== undefined)
    params.set('pageSize', String(query.pageSize))
  if (query.shopId) params.set('shopId', query.shopId)
  if (query.search?.trim()) params.set('search', query.search.trim())
  if (query.category) params.set('category', query.category)
  if (query.sort && query.sort !== 'newest') params.set('sort', query.sort)
  return marketplaceRequest(`/api/favorites/shop-products?${params}`, 'GET')
}

export async function favoriteState(
  id: string
): Promise<{ favorited: boolean }> {
  return marketplaceRequest(`/api/favorites/${encodeURIComponent(id)}`, 'GET')
}

export async function setFavorite(
  id: string,
  enabled: boolean
): Promise<{ favorited: boolean }> {
  return marketplaceRequest(
    `/api/favorites/${encodeURIComponent(id)}`,
    enabled ? 'POST' : 'DELETE'
  )
}
