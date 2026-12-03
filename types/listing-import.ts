import type { ProductDestination } from '@/lib/product-destination'
import type { ListingChannel } from './listing'

export type ListingImportRowInput = {
  line: number
  title: string
  description: string
  priceCents: number
  category: string
  subcategory?: string
  condition: string
  fulfillment: 'DELIVERY'
  paymentMethod: 'uu_pay'
  deliveryMethod: 'courier' | 'seller_delivery'
  pickupArea?: string
  destination?: ProductDestination
  estimatedDeliveryFeeCents: number
  imageUrls: string[]
  /** Shop-only initial on-hand quantity. Resale imports must omit this field. */
  quantity?: number
}

export type ListingImportBatch = {
  batchId: string
  channel: ListingChannel
  status:
    | 'awaiting_media'
    | 'ready_to_create'
    | 'processing'
    | 'completed'
    | 'failed'
    | 'cancelled'
  rowCount: number
  createdAt?: string
  updatedAt?: string
}
