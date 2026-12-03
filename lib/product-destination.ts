import { canadianProvinces, fullCanadianPostalCode } from '@/lib/delivery-destination'
import type { VerifiedDeliveryAddress } from '@/lib/delivery-destination'

/** Optional product preference, NOT a buyer's delivery selection. */
export type ProductDestination = {
  placeId: string
  streetNumber: string
  streetName: string
  unit: string
  city: string
  provinceCode: string
  postalCode: string
}
export type ProductDeliveryArea = {
  countryCode: 'CA'
  provinceCode: string
  cityLabel: string
  postalPrefix: string
}
const fields = ['placeId','streetNumber','streetName','unit','city','provinceCode','postalCode'] as const
const limits = [256,40,120,80,120,2,7]
export function parseProductDestination(value: unknown): ProductDestination | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid Destination.')
  const v = value as Record<string, unknown>
  if (Object.keys(v).some(k => !fields.includes(k as typeof fields[number]))) throw new Error('Unsupported Destination field.')
  const d = Object.fromEntries(fields.map((k,i) => {
    const field = v[k] ?? ''
    if (typeof field !== 'string' || field.trim().length > limits[i] || /[\u0000-\u001f\u007f]/.test(field)) throw new Error('Invalid Destination field: '+k+'.')
    return [k,field.trim()]
  })) as ProductDestination
  if (!fields.some(k => d[k])) return null
  if (d.placeId && !/^[A-Za-z0-9_-]{6,256}$/.test(d.placeId)) throw new Error('Invalid Destination Place ID.')
  const addressFields = [d.streetNumber,d.streetName,d.city,d.provinceCode,d.postalCode]
  if (addressFields.some(Boolean) || !d.placeId) {
    if (!addressFields.every(Boolean)) throw new Error('Destination requires street number, street name, city, province and full postal code, or a Place ID alone.')
    d.provinceCode = d.provinceCode.toUpperCase()
    const postal = fullCanadianPostalCode(d.postalCode)
    if (!canadianProvinces.includes(d.provinceCode) || !postal) throw new Error('Invalid Canadian Destination province or postal code.')
    d.postalCode = postal
  }
  return d
}
export function productDestinationFromPlace(placeId: string, address: VerifiedDeliveryAddress, unit = ''): ProductDestination {
  const value = parseProductDestination({placeId,streetNumber:address.streetNumber,streetName:address.streetName,unit,city:address.city,provinceCode:address.provinceCode,postalCode:address.postalCode})
  if (!value || !value.streetNumber || !value.streetName || address.countryCode !== 'CA') throw new Error('Choose a complete Canadian street address.')
  return value
}
const normalize = (v:string) => v.normalize('NFC').toLocaleLowerCase('en-CA').replace(/\s+/g,' ').trim()
export function matchesProductDestination(input: ProductDestination, canonical: ProductDestination): boolean {
  if (input.placeId && input.placeId !== canonical.placeId) return false
  return (['streetNumber','streetName','city','provinceCode','postalCode'] as const).every(k => !input[k] || normalize(input[k]) === normalize(canonical[k]))
}
export function productDeliveryArea(value: unknown): ProductDeliveryArea | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const v = value as Record<string,unknown>
  if (Object.keys(v).some(k=>!['country_code','province_code','city_label','postal_prefix'].includes(k)) || v.country_code !== 'CA' || typeof v.province_code !== 'string' || !canadianProvinces.includes(v.province_code) || typeof v.city_label !== 'string' || !v.city_label.trim() || v.city_label.length > 120 || typeof v.postal_prefix !== 'string' || !/^[ABCEGHJKLMNPRSTVXY][0-9][ABCEGHJKLMNPRSTVWXYZ]$/.test(v.postal_prefix)) return null
  return {countryCode:'CA',provinceCode:v.province_code,cityLabel:v.city_label,postalPrefix:v.postal_prefix}
}
