import type {
  CreateListingInput,
  Listing,
  ListingQuery,
  OwnerListingQuery,
  UpdateListingInput,
} from '@/types/listing'

export async function marketplaceRequest<T>(
  path: string,
  method: string,
  input?: unknown
): Promise<T> {
  if (path === '/api/auth/sign-out' && typeof window !== 'undefined') {
    window.dispatchEvent(new Event('marketplace-session-ended'))
    try {
      localStorage.setItem('marketplace-session-ended', String(Date.now()))
    } catch {
      /* No persistent credentials. */
    }
  }
  const response = await fetch(path, {
    method,
    cache: 'no-store',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Marketplace-Request': '1',
    },
    ...(input !== undefined ? { body: JSON.stringify(input) } : {}),
  })
  const body = await response.json().catch(() => null)
  if (!response.ok)
    throw new Error(
      body?.error || 'Unable to complete the request. Please try again.'
    )
  if (path === '/api/auth/sign-out' && typeof window !== 'undefined')
    window.dispatchEvent(new Event('marketplace-session-ended'))
  return body
}

export async function getListings(
  query: ListingQuery = {}
): Promise<Listing[]> {
  const params = new URLSearchParams()
  Object.entries(query).forEach(([key, value]) => {
    if (value !== undefined) params.set(key, String(value))
  })
  return marketplaceRequest(`/api/listings?${params}`, 'GET')
}
export async function getListing(id: string): Promise<Listing | null> {
  return marketplaceRequest(`/api/listings/${encodeURIComponent(id)}`, 'GET')
}
export async function createListing(
  input: CreateListingInput
): Promise<Listing> {
  return marketplaceRequest('/api/listings', 'POST', input)
}
export async function createShopListing(
  input: CreateListingInput,
  actionId: string
): Promise<Listing> {
  return marketplaceRequest('/api/listings/shop', 'POST', { input, actionId })
}
export async function updateListing(
  id: string,
  input: UpdateListingInput
): Promise<Listing> {
  return marketplaceRequest(
    `/api/listings/${encodeURIComponent(id)}`,
    'PATCH',
    input
  )
}
export async function deleteListing(id: string): Promise<void> {
  await marketplaceRequest(`/api/listings/${encodeURIComponent(id)}`, 'DELETE')
}
export async function markListingSold(id: string): Promise<Listing> {
  return marketplaceRequest(
    `/api/listings/${encodeURIComponent(id)}/sold`,
    'POST'
  )
}
export async function getMyListings(
  query: OwnerListingQuery = {}
): Promise<Listing[]> {
  const params = new URLSearchParams({ mine: 'true' })
  if (query.channel !== undefined) params.set('channel', query.channel)
  return marketplaceRequest(`/api/listings?${params}`, 'GET')
}

export async function uploadListingImage(
  id: string,
  file: File,
  slot?: number
): Promise<Listing> {
  const { validateListingImage } = await import(
    /* webpackChunkName: 'listing-image-validation' */ '@/lib/listing-images'
  )
  validateListingImage(file)
  const response = await fetch(
    `/api/listing-images/${encodeURIComponent(id)}${
      slot === undefined ? '' : `?slot=${slot}`
    }`,
    {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'Content-Type': file.type, 'X-Marketplace-Request': '1' },
      body: file,
    }
  )
  const body = await response.json()
  if (!response.ok)
    throw new Error(body.error || 'Image upload failed. Please try again.')
  return body
}
export function removeListingImage(id: string, url: string): Promise<Listing> {
  return marketplaceRequest(
    `/api/listing-images/${encodeURIComponent(id)}?url=${encodeURIComponent(
      url
    )}`,
    'DELETE'
  )
}

export async function finalizeListing(id: string): Promise<Listing> {
  return marketplaceRequest(
    `/api/listings/${encodeURIComponent(id)}/finalize`,
    'POST'
  )
}
export async function abandonListing(id: string): Promise<void> {
  await marketplaceRequest(
    `/api/listings/${encodeURIComponent(id)}/abandon`,
    'POST'
  )
}

/** Owner-only reconciliation, including unpublished creation state. */
export async function getCreationListing(id: string): Promise<Listing> {
  return marketplaceRequest(
    `/api/listings/${encodeURIComponent(id)}/creation`,
    'GET'
  )
}
