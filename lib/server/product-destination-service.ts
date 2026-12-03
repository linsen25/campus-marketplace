import { ListingApiError } from '@/lib/listing-validation'
import { parseProductDestination, productDestinationFromPlace, matchesProductDestination } from '@/lib/product-destination'
import type { ProductDestination } from '@/lib/product-destination'
import { guardPlacesRate, searchPlaces } from '@/lib/server/places-service'
import type { InternalPlaceDetails } from '@/lib/server/places-service'
import type { PlaceSuggestion } from '@/types/meeting-location'
import { createClient } from '@supabase/supabase-js'
import { requireUuServerSecret } from '@/lib/server/supabase-secret'

/** Server-side only. Never trust a client address or a client-supplied proof reference. */
export async function verifyProductDestination(input: ProductDestination, actor: string): Promise<ProductDestination> {
  const d = parseProductDestination(input)
  if (!d) throw new ListingApiError('Choose a Destination.')
  const details = async (id:string, token:string) => {
    guardPlacesRate(actor)
    const p = await searchPlaces('details',id,token,fetch,false,true) as InternalPlaceDetails
    if (!p.deliveryAddress || p.placeId !== id) throw new ListingApiError('Choose a complete Canadian street address.',422)
    try { return productDestinationFromPlace(p.placeId,p.deliveryAddress,d.unit) } catch { throw new ListingApiError('Choose a complete Canadian street address.',422) }
  }
  if (d.placeId) {
    const canonical = await details(d.placeId,crypto.randomUUID())
    if (!matchesProductDestination(d,canonical)) throw new ListingApiError('Destination does not match the selected Google address. Check all address fields.',422)
    return canonical
  }
  // A CSV without a Place ID must resolve to one exact match; never take the first suggestion blindly.
  const token = crypto.randomUUID()
  guardPlacesRate(actor)
  const suggestions = await searchPlaces('autocomplete',`${d.streetNumber} ${d.streetName}, ${d.city}, ${d.provinceCode} ${d.postalCode}, Canada`,token) as PlaceSuggestion[]
  const matches: ProductDestination[] = []
  for (const id of Array.from(new Set(suggestions.map(s=>s.placeId)))) {
    try {
      const canonical = await details(id,crypto.randomUUID())
      if (matchesProductDestination(d,canonical)) matches.push(canonical)
    } catch (error) {
      if (!(error instanceof ListingApiError && error.status === 422)) throw error
    }
  }
  if (matches.length !== 1) throw new ListingApiError('Destination could not be matched uniquely. Check the full address or supply its Google Place ID.',422)
  return matches[0]
}
export async function stageProductDestination(input: ProductDestination | null | undefined, actor: string) {
  if (!input) return {preferred_destination_ref:null,preferred_delivery_area:null}
  const canonical = await verifyProductDestination(input,actor)
  const secret = requireUuServerSecret()
  const client = createClient(secret.url,secret.key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}})
  const {data,error} = await client.rpc('marketplace_stage_product_destination',{p_actor:actor,p_destination:canonical})
  if (error || typeof data !== 'string' || !/^[0-9a-f-]{36}$/i.test(data)) throw new ListingApiError('Unable to save verified Destination. Please retry.',503)
  return {preferred_destination_ref:data,preferred_delivery_area:{country_code:'CA',province_code:canonical.provinceCode,city_label:canonical.city,postal_prefix:canonical.postalCode.slice(0,3)}}
}
