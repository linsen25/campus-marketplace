import { ListingApiError } from '@/lib/listing-validation'

export const SHOP_TAG_MAX_COUNT = 3
export const SHOP_TAG_MAX_LENGTH = 20
export const recommendedShopTags = [
  'Fast shipping',
  'Careful packaging',
  'Quick response',
  'Local pickup',
  'Student-owned',
  'Handmade',
  'Vintage',
  'Eco-friendly',
] as const

/** JavaScript code points, matching PostgreSQL char_length for supported text. */
export function normalizeShopTag(value: string) {
  return value.trim().replace(/\s+/gu, ' ')
}

export function shopTagKey(value: string) {
  return normalizeShopTag(value).toLocaleLowerCase()
}

export function shopTagLength(value: string) {
  return Array.from(value).length
}

export function validateShopTags(input: unknown): string[] {
  if (!Array.isArray(input))
    throw new ListingApiError('Shop Tags must be a list.')
  if (input.length > SHOP_TAG_MAX_COUNT)
    throw new ListingApiError(`Choose at most ${SHOP_TAG_MAX_COUNT} Shop Tags.`)
  const tags = input.map((value) => {
    if (typeof value !== 'string')
      throw new ListingApiError('Each Shop Tag must be text.')
    const tag = normalizeShopTag(value)
    if (!tag || shopTagLength(tag) > SHOP_TAG_MAX_LENGTH)
      throw new ListingApiError(
        `Each Shop Tag must be 1–${SHOP_TAG_MAX_LENGTH} characters.`
      )
    return tag
  })
  if (new Set(tags.map(shopTagKey)).size !== tags.length)
    throw new ListingApiError('Shop Tags cannot be duplicated.')
  return tags
}
