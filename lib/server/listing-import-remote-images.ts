import { lookup } from 'node:dns/promises'
import https from 'node:https'
import { isIP } from 'node:net'

import {
  hasImageSignature,
  listingImageRules,
  validateListingImage,
} from '@/lib/listing-images'
import { ListingApiError } from '@/lib/listing-validation'
import { recoverListingImage } from '@/lib/server/listing-image-recovery'
import type { MarketplaceClient } from '@/lib/supabase/server'

const maxRedirects = 3
const requestTimeoutMs = 8_000

export function validateImportImageUrl(value: unknown): string {
  if (typeof value !== 'string' || value.length < 1 || value.length > 2048)
    throw new ListingApiError('Each image URL must be a valid HTTPS URL.')
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new ListingApiError('Each image URL must be a valid HTTPS URL.')
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    (url.port && url.port !== '443')
  )
    throw new ListingApiError('Each image URL must be a public HTTPS URL.')
  return url.toString()
}

export function isPublicNetworkAddress(address: string): boolean {
  const kind = isIP(address)
  if (kind === 4) {
    const [first, second] = address.split('.').map(Number)
    return !(
      first === 0 ||
      first === 10 ||
      first === 127 ||
      first >= 224 ||
      (first === 100 && second >= 64 && second <= 127) ||
      (first === 169 && second === 254) ||
      (first === 172 && second >= 16 && second <= 31) ||
      (first === 192 && second === 168) ||
      (first === 192 && second === 0) ||
      (first === 192 && second === 2) ||
      (first === 198 && (second === 18 || second === 19 || second === 51)) ||
      (first === 203 && second === 0)
    )
  }
  if (kind === 6) {
    const normalized = address.toLowerCase()
    const mapped = normalized.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/)
    if (mapped) return isPublicNetworkAddress(mapped[1])
    return !(
      normalized === '::' ||
      normalized === '::1' ||
      normalized.startsWith('fe80:') ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd')
    )
  }
  return false
}

async function resolvePublicAddress(hostname: string) {
  let records: Awaited<ReturnType<typeof lookup>>[]
  try {
    // Deliberately reject IPv6-only targets. Pinning a verified IPv4 address
    // into https.request avoids a second hostname resolution / DNS rebind.
    records = await lookup(hostname, { all: true, family: 4, verbatim: true })
  } catch {
    throw new ListingApiError('Image host could not be resolved.', 422)
  }
  if (
    !records.length ||
    records.some((record) => !isPublicNetworkAddress(record.address))
  )
    throw new ListingApiError(
      'Image URL must resolve to a public address.',
      422
    )
  return records[0]
}

async function downloadImage(
  urlValue: string,
  redirects = 0
): Promise<{
  bytes: Buffer
  contentType: typeof listingImageRules.mimeTypes[number]
}> {
  const url = new URL(validateImportImageUrl(urlValue))
  const address = await resolvePublicAddress(url.hostname)
  return new Promise((resolve, reject) => {
    const request = https.request(
      url,
      {
        method: 'GET',
        // Use the verified public IPv4 address for this request.
        family: 4,
        headers: { Accept: listingImageRules.mimeTypes.join(', ') },
        lookup: (_hostname, _options, callback) =>
          callback(null, address.address, address.family),
      },
      (response) => {
        const status = response.statusCode || 0
        if ([301, 302, 303, 307, 308].includes(status)) {
          const location = response.headers.location
          response.resume()
          if (!location || redirects >= maxRedirects)
            return reject(
              new ListingApiError('Image URL redirect is invalid.', 422)
            )
          return downloadImage(
            new URL(location, url).toString(),
            redirects + 1
          ).then(resolve, reject)
        }
        if (status !== 200) {
          response.resume()
          return reject(
            new ListingApiError('Image URL could not be downloaded.', 422)
          )
        }
        const contentType = String(response.headers['content-type'] || '')
          .split(';', 1)[0]
          .toLowerCase()
        if (!listingImageRules.mimeTypes.includes(contentType)) {
          response.resume()
          return reject(
            new ListingApiError(
              'Image URL must return a JPEG, PNG, or WebP image.',
              422
            )
          )
        }
        const declared = Number(response.headers['content-length'] || 0)
        if (
          !Number.isSafeInteger(declared) ||
          declared > listingImageRules.maxBytes
        ) {
          response.resume()
          return reject(
            new ListingApiError('Each remote image must be at most 3 MB.', 422)
          )
        }
        const chunks: Uint8Array[] = []
        let size = 0
        response.on('data', (chunk: Uint8Array) => {
          size += chunk.length
          if (size > listingImageRules.maxBytes) {
            response.destroy(
              new ListingApiError(
                'Each remote image must be at most 3 MB.',
                422
              )
            )
            return
          }
          chunks.push(chunk)
        })
        response.once('error', reject)
        response.once('end', () => {
          try {
            const bytes = Buffer.concat(chunks)
            validateListingImage({ size: bytes.length, type: contentType })
            if (!hasImageSignature(Uint8Array.from(bytes), contentType))
              throw new ListingApiError(
                'Image contents do not match its declared type.',
                422
              )
            resolve({ bytes, contentType })
          } catch (error) {
            reject(error)
          }
        })
      }
    )
    request.setTimeout(requestTimeoutMs, () =>
      request.destroy(new ListingApiError('Image download timed out.', 504))
    )
    request.once('error', (error) =>
      reject(
        error instanceof ListingApiError
          ? error
          : new ListingApiError('Image URL could not be downloaded.', 422)
      )
    )
    request.end()
  })
}

/** Downloads into the existing protected manifest; slot reconciliation is idempotent. */
export async function importRemoteListingImages(
  client: MarketplaceClient,
  listingId: string,
  ownerId: string,
  imageUrls: readonly string[]
): Promise<void> {
  for (let index = 0; index < imageUrls.length; index += 1) {
    const image = await downloadImage(imageUrls[index])
    await recoverListingImage(client, listingId, ownerId, {
      slot: index + 1,
      bytes: image.bytes,
      contentType: image.contentType,
    })
  }
}
