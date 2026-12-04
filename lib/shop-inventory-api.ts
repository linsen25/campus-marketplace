import { marketplaceRequest } from '@/lib/listings-api'
import type { ShopInventory } from '@/types/listing'

export const getShopInventory = (listingId: string) =>
  marketplaceRequest<ShopInventory>(
    `/api/shop/inventory?listingId=${encodeURIComponent(listingId)}`,
    'GET'
  )

export type InventoryAdjustment = {
  actionId: string
  delta: number
  expectedRevision: number
}

export class InventoryAdjustmentHttpError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

/** Keep status available to distinguish a rejected command from a lost receipt. */
export async function adjustShopInventory(
  listingId: string,
  change: InventoryAdjustment
): Promise<ShopInventory> {
  const response = await fetch(
    `/api/shop/inventory?listingId=${encodeURIComponent(listingId)}`,
    {
      method: 'PATCH',
      cache: 'no-store',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        'X-Marketplace-Request': '1',
      },
      body: JSON.stringify(change),
    }
  )
  const body = await response.json().catch(() => null)
  if (!response.ok)
    throw new InventoryAdjustmentHttpError(
      typeof body?.error === 'string' ? body.error : 'Unable to adjust inventory.',
      response.status
    )
  if (
    !body ||
    !['onHandQuantity', 'reservedQuantity', 'availableQuantity', 'lowStockThreshold', 'revision'].every(
      (key) => Number.isSafeInteger(body[key]) && body[key] >= (key === 'revision' ? 1 : 0)
    ) ||
    body.availableQuantity !== body.onHandQuantity - body.reservedQuantity ||
    body.revision <= change.expectedRevision ||
    typeof body.updatedAt !== 'string' ||
    !Number.isFinite(Date.parse(body.updatedAt)) ||
    (body.listingStatus !== undefined &&
      !['available', 'pending', 'reserved', 'sold', 'moderated'].includes(body.listingStatus))
  )
    throw new Error('Inventory adjustment receipt is unavailable.')
  return body
}
