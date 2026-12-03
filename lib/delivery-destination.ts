/** Structured, transient address returned by the authenticated Google Places endpoint.
 * This object must never be included in shared Offer terms or a message.
 */
export type VerifiedDeliveryAddress = {
  street: string
  streetNumber?: string
  streetName?: string
  city: string
  provinceCode: string
  postalCode: string
  countryCode: 'CA'
}

/** Private buyer-only selection. Never put this in OfferTerms. */
export type DeliverySelection = {
  placeId: string
  unit: string
  recipientName: string
  phone: string
  instructions: string
}

/** Private contact details: never include these in OfferTerms or shared summaries. */
export function deliveryContactError(recipientName: string, phone: string, instructions: string): string {
  const hasControl = (value: string) => /[\u0000-\u001f\u007f]/.test(value)
  if (!recipientName.trim() || recipientName.trim().length > 120 || hasControl(recipientName)) return 'Enter the recipient name (up to 120 characters).'
  if (phone.trim() && (!/^\+?[0-9 ().-]{7,40}$/.test(phone.trim()) || !/^\d{7,15}$/.test(phone.replace(/\D/g, '')))) return 'Enter a valid phone number or leave it blank.'
  if (instructions.length > 1000 || hasControl(instructions)) return 'Enter delivery instructions of up to 1000 characters.'
  return ''
}
export type StoredDeliverySelection = VerifiedDeliveryAddress & DeliverySelection

export const canadianProvinces = ['AB','BC','MB','NB','NL','NS','NT','NU','ON','PE','QC','SK','YT']
export function fullCanadianPostalCode(value: string): string | null {
  const code = value.toUpperCase().replace(/\s/g, '')
  return /^[ABCEGHJKLMNPRSTVXY][0-9][ABCEGHJKLMNPRSTVWXYZ][0-9][ABCEGHJKLMNPRSTVWXYZ][0-9]$/.test(code)
    ? code.slice(0, 3) + ' ' + code.slice(3) : null
}

function clean(value: unknown, max: number): string {
  return typeof value === 'string' && value.trim().length <= max && !/[\u0000-\u001f\u007f]/.test(value) ? value.trim() : ''
}

/** No guesses: missing street number, route, locality or full postal code require another selection. */
export function parseDeliveryAddress(components: unknown): VerifiedDeliveryAddress | null {
  if (!Array.isArray(components)) return null
  const field = (type: string, short = false) => {
    const match = components.find((c) => c && typeof c === 'object' && Array.isArray(c.types) && c.types.includes(type))
    return clean(match?.[short ? 'shortText' : 'longText'], 250)
  }
  const country = field('country', true).toUpperCase()
  const province = field('administrative_area_level_1', true).toUpperCase()
  const city = field('locality') || field('postal_town')
  const number = field('street_number')
  const route = field('route')
  const postalCode = fullCanadianPostalCode(field('postal_code'))
  const street = `${number} ${route}`.trim()
  if (country !== 'CA' || !canadianProvinces.includes(province) || !city || city.length > 120 || !number || !route || street.length > 120 || !postalCode) return null
  return {street, streetNumber: number, streetName: route, city, provinceCode: province, postalCode, countryCode: 'CA'}
}
