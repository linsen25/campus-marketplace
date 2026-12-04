import { createHash } from 'crypto'

import { ListingApiError } from '@/lib/listing-validation'
import { requireMarketplaceUser } from '@/lib/server/marketplace-auth'
import { preparePublicTextSafety } from '@/lib/server/content-safety-review-write'
import {
  validateCreateShopProfile,
  validateShopProfilePatch,
} from '@/lib/shop-profile'
import { createMarketplaceClient } from '@/lib/supabase/server'
import type {
  MarketplaceClient,
  MarketplaceContext,
} from '@/lib/supabase/server'
import type { OwnerShop } from '@/types/shop'

type ShopProfileRow = {
  id: string
  owner_id: string
  name: string
  category: string
  description: string
  about: string | null
  tags: string[]
  logo_path: string | null
  created_at: string
  updated_at: string
}
const selection =
  'id,owner_id,name,category,description,about,tags,logo_path,created_at,updated_at'
const legacySelection =
  'id,owner_id,name,category,description,created_at,updated_at'

/**
 * This must stay byte-for-byte aligned with
 * `guard_shop_profile_content_safety` in the forward migration. A Shop's
 * category is enumerated; public free text is its name, description, and
 * optional About copy.
 */
function publicShopText(input: {
  name: string
  description: string
  about?: string | null
}) {
  return `${input.name}\n${input.description}\n${input.about ?? ''}`
}

async function prepareShopProfileSafety(
  client: MarketplaceClient,
  ownerId: string,
  input: { name: string; description: string; about?: string | null }
) {
  await preparePublicTextSafety(client, ownerId, [
    {
      surface: 'shop_text',
      subjectKey: `${ownerId.toLowerCase()}:shop-profile`,
      text: publicShopText(input),
    },
  ])
}

/** Opaque validator; retain PostgreSQL's full timestamp string, never Date.parse. */
export function ownerShopETag(shop: OwnerShop): string {
  return `"shop-${createHash('sha256')
    .update(
      JSON.stringify([
        shop.id,
        shop.ownerId,
        shop.updatedAt,
        shop.name,
        shop.category,
        shop.description,
        shop.about,
        shop.tags,
        shop.logoPath,
      ])
    )
    .digest('hex')}"`
}

export function mapOwnerShop(row: ShopProfileRow): OwnerShop {
  return {
    id: row.id,
    ownerId: row.owner_id,
    name: row.name,
    category: row.category,
    description: row.description,
    about: row.about ?? null,
    tags: row.tags ?? [],
    logoPath: row.logo_path ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function checkError(error: { code?: string } | null) {
  if (!error) return
  if (error.code === '42501')
    throw new ListingApiError(
      'You do not have permission to manage this Shop.',
      403
    )
  if (['23514', '23502', '22001'].includes(error.code || ''))
    throw new ListingApiError('Check the Shop profile fields.')
  throw new ListingApiError('Shop profile unavailable. Please retry.', 503)
}

/** Session-bound owner profile access; provisioning grants no activation. */
export function createShopProfileRepository(context: MarketplaceContext) {
  const client = createMarketplaceClient(context)
  async function read(ownerId: string) {
    let { data, error } = await client
      .from('shops')
      .select<typeof selection, ShopProfileRow>(selection)
      .eq('owner_id', ownerId)
      .maybeSingle()
    // `logo_path` is added by an unapplied forward migration in environments
    // still serving the prior Shop schema.  Owner profile reads remain safely
    // compatible; writes and Logo APIs still require the new schema.
    if (error?.code === '42703') {
      const legacy = await client
        .from('shops')
        .select<
          typeof legacySelection,
          Omit<ShopProfileRow, 'logo_path' | 'about' | 'tags'>
        >(legacySelection)
        .eq('owner_id', ownerId)
        .maybeSingle()
      data = legacy.data
        ? ({
            ...legacy.data,
            logo_path: null,
            about: null,
            tags: [],
          } as ShopProfileRow)
        : null
      error = legacy.error
    }
    checkError(error)
    return data
  }
  return {
    async createOwnShop(input: unknown): Promise<OwnerShop> {
      const user = await requireMarketplaceUser(client)
      const fields = validateCreateShopProfile(input)
      await prepareShopProfileSafety(client, user.id, fields)
      const { data, error } = await client
        .rpc('marketplace_create_shop', {
          p_input: {
            name: fields.name,
            category: fields.category,
            description: fields.description,
          },
        })
        .single<ShopProfileRow>()
      if (error?.code === '23505')
        throw new ListingApiError('Shop already exists.', 409)
      checkError(error)
      if (!data)
        throw new ListingApiError(
          'Shop profile unavailable. Please retry.',
          503
        )
      return mapOwnerShop(data)
    },
    async provisionInitialPaidShop(
      input: unknown,
      actionId: string
    ): Promise<OwnerShop> {
      const user = await requireMarketplaceUser(client)
      const fields = validateCreateShopProfile(input)
      if (
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          actionId
        )
      )
        throw new ListingApiError('A valid Shop setup action is required.')
      await prepareShopProfileSafety(client, user.id, fields)
      const { data, error } = await client
        .rpc('marketplace_provision_initial_paid_shop', {
          p_input: fields,
          p_action_id: actionId,
        })
        .single<ShopProfileRow>()
      if (error?.code === '23505')
        throw new ListingApiError(
          'This Shop setup request changed. Please retry.',
          409
        )
      checkError(error)
      if (!data)
        throw new ListingApiError('Shop setup unavailable. Please retry.', 503)
      return mapOwnerShop(data)
    },
    async getOwnShop(): Promise<OwnerShop | null> {
      const user = await requireMarketplaceUser(client)
      const row = await read(user.id)
      return row ? mapOwnerShop(row) : null
    },
    async updateOwnShop(input: unknown, ifMatch?: string): Promise<OwnerShop> {
      const user = await requireMarketplaceUser(client)
      const current = await read(user.id)
      if (!current) throw new ListingApiError('Shop profile not found.', 404)
      const patch = validateShopProfilePatch(input, current)
      await prepareShopProfileSafety(client, user.id, {
        name: patch.name ?? current.name,
        description: patch.description ?? current.description,
        about: patch.about === undefined ? current.about : patch.about,
      })
      if (ifMatch !== undefined && !/^"shop-[a-f0-9]{64}"$/.test(ifMatch))
        throw new ListingApiError('Invalid Shop version.')
      if (
        ifMatch !== undefined &&
        ifMatch !== ownerShopETag(mapOwnerShop(current))
      )
        throw new ListingApiError(
          'Your Shop changed elsewhere. Close and reopen this editor to review the latest information.',
          409
        )
      let update = client.from('shops').update(patch).eq('owner_id', user.id)
      if (ifMatch !== undefined) {
        update = update
          .eq('id', current.id)
          .eq('updated_at', current.updated_at)
          .eq('name', current.name)
          .eq('category', current.category)
          .eq('description', current.description)
        update =
          current.about === null
            ? update.is('about', null)
            : update.eq('about', current.about)
        update = update.eq('tags', current.tags)
      }
      const { data, error } = await update
        .select<typeof selection, ShopProfileRow>(selection)
        .maybeSingle()
      checkError(error)
      if (!data) {
        if (ifMatch !== undefined && (await read(user.id)))
          throw new ListingApiError(
            'Your Shop changed elsewhere. Close and reopen this editor to review the latest information.',
            409
          )
        throw new ListingApiError('Shop profile not found.', 404)
      }
      return mapOwnerShop(data)
    },
  }
}
