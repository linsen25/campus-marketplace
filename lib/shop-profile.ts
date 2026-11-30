import { ListingApiError, listingInputRecord } from '@/lib/listing-validation'
import { shopIdentityError } from '@/lib/shop-presentation'
import { validateShopTags } from '@/lib/shop-tags'
import type {
  CreateShopProfileInput,
  OwnerShop,
  UpdateShopProfileInput,
} from '@/types/shop'

/** Explicit creation, with no defaults or client-supplied authority. */
export function validateCreateShopProfile(
  input: unknown
): CreateShopProfileInput {
  const fields = listingInputRecord(input)
  const allowed = ['name', 'category', 'description', 'about'] as const
  if (
    Object.keys(fields).some(
      (key) => !allowed.includes(key as typeof allowed[number])
    ) ||
    ['name', 'category', 'description'].some(
      (key) => !Object.prototype.hasOwnProperty.call(fields, key)
    )
  )
    throw new ListingApiError(
      'Provide only name, category, description, and optional About.'
    )
  if (
    ['name', 'category', 'description'].some(
      (key) => typeof fields[key] !== 'string'
    )
  )
    throw new ListingApiError('Shop profile fields must be text.')
  const profile = {
    name: (fields.name as string).trim(),
    category: fields.category as string,
    description: (fields.description as string).trim(),
    about:
      typeof fields.about === 'string' ? fields.about.trim() || null : null,
  }
  if (
    fields.about !== undefined &&
    fields.about !== null &&
    typeof fields.about !== 'string'
  )
    throw new ListingApiError('About must be text or null.')
  if (profile.about && profile.about.length > 400)
    throw new ListingApiError('About must be 400 characters or fewer.')
  const error = shopIdentityError({
    shopName: profile.name,
    category: profile.category,
    description: profile.description,
  })
  if (error) throw new ListingApiError(error)
  return profile
}

/** Same identity rules as the current Shop editor; never accepts authority fields. */
export function validateShopProfilePatch(
  input: unknown,
  current: Pick<OwnerShop, 'category' | 'description' | 'name'>
): UpdateShopProfileInput {
  const fields = listingInputRecord(input)
  const allowed = ['name', 'category', 'description', 'about', 'tags'] as const
  if (
    !Object.keys(fields).length ||
    Object.keys(fields).some(
      (key) => !allowed.includes(key as typeof allowed[number])
    )
  )
    throw new ListingApiError(
      'Only Shop name, category, description, and About may be changed.'
    )
  const patch: UpdateShopProfileInput = {}
  for (const key of allowed) {
    if (key === 'about' || key === 'tags') continue
    if (Object.prototype.hasOwnProperty.call(fields, key)) {
      if (typeof fields[key] !== 'string')
        throw new ListingApiError('Shop profile fields must be text.')
      patch[key] = (fields[key] as string).trim()
    }
  }
  if (Object.prototype.hasOwnProperty.call(fields, 'about')) {
    if (fields.about !== null && typeof fields.about !== 'string')
      throw new ListingApiError('About must be text or null.')
    const about = typeof fields.about === 'string' ? fields.about.trim() : ''
    if (about.length > 400)
      throw new ListingApiError('About must be 400 characters or fewer.')
    patch.about = about || null
  }
  if (Object.prototype.hasOwnProperty.call(fields, 'tags'))
    patch.tags = validateShopTags(fields.tags)
  const merged = { ...current, ...patch }
  const error = shopIdentityError({
    shopName: merged.name,
    category: merged.category,
    description: merged.description,
  })
  if (error) throw new ListingApiError(error)
  return patch
}
