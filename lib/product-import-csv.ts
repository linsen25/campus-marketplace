import { parseProductDestination } from '@/lib/product-destination'
import type { ProductDestination } from '@/lib/product-destination'
import { listingConditions } from '@/lib/listing-metadata'
import {
  isMarketCategory,
  isMarketPair,
  marketCategories,
  marketSubcategoryOptions,
} from '@/lib/market-taxonomy'
import type { ListingChannel, ListingPaymentMode } from '@/types/listing'

export const productImportLimits = {
  bytes: 1024 * 1024,
  rows: 100,
} as const

const requiredHeaders = [
  'title',
  'description',
  'price_cad',
  'category',
  'condition',
  'fulfillment',
  'payment_method',
] as const

const optionalHeaders = [
  'subcategory',
  'pickup_area',
  'estimated_delivery_fee_cad',
  'delivery_method',
  'destination_place_id',
  'destination_street_number',
  'destination_street',
  'destination_unit',
  'destination_city',
  'destination_province',
  'destination_postal_code',
] as const

const shopOnlyHeaders = ['quantity'] as const

const imageUrlHeaders = Array.from(
  { length: 6 },
  (_, index) => `image url ${index + 1}`
)

const unsupportedHeaders = new Set([
  'status',
  'listing_channel',
  'seller_id',
  'id',
  'inventory',
  'sku',
  'draft',
  'photo_url',
  'photo_urls',
  'meeting_place_id',
  'meeting_location',
])

export type ProductImportRow = {
  line: number
  title: string
  description: string
  priceCents: number
  category: string
  subcategory?: string
  condition: string
  fulfillment: 'DELIVERY' | 'ON_CAMPUS'
  paymentMethod: ListingPaymentMode
  pickupArea?: string
  estimatedDeliveryFeeCents: number
  deliveryMethod: string
  destination?: ProductDestination
  imageUrls: string[]
  quantity?: number
  potentialDuplicateReason?: string
  errors: string[]
}

export type ProductImportPreview = {
  rows: ProductImportRow[]
  fileErrors: string[]
  validCount: number
  invalidCount: number
  /** Invalid rows never reach the server-side image downloader. */
  submissionBlocked: boolean
}

export function productImportTemplate(channel: ListingChannel) {
  const headers = [
    ...requiredHeaders,
    ...optionalHeaders,
    ...(channel === 'shop' ? ['Quantity'] : []),
    ...imageUrlHeaders.map((header) =>
      header.replace(/\b\w/g, (letter) => letter.toUpperCase())
    ),
  ]
  const sample = [
    channel === 'shop' ? 'Example shop product' : 'Example resale product',
    'Replace this sample description before importing.',
    '12.50',
    'Textbooks & School',
    channel === 'shop' ? 'new' : 'good',
    'DELIVERY',
    'uu_pay',
    'Textbooks',
    '',
    '0.00',
    'courier',
    '', '', '', '', '', '', '',
    ...(channel === 'shop' ? ['1'] : []),
    'https://images.example.com/example-product.jpg',
    '',
    '',
    '',
    '',
    '',
  ]
  return `\uFEFF${[headers, sample].map(csvLine).join('\r\n')}\r\n`
}

export function downloadProductImportTemplate(channel: ListingChannel) {
  const blob = new Blob([productImportTemplate(channel)], {
    type: 'text/csv;charset=utf-8',
  })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `${channel}-product-import-template.csv`
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}

export function previewProductImportCsv(
  csv: string,
  channel: ListingChannel
): ProductImportPreview {
  const fileErrors: string[] = []
  const records = parseCsv(csv, fileErrors)
  if (fileErrors.length) return emptyPreview(fileErrors)
  if (!records.length)
    return emptyPreview([
      'CSV is empty. Add a header row and at least one product.',
    ])
  const headers = records[0].cells.map((header) => header.trim().toLowerCase())
  const duplicateHeaders = headers.filter(
    (header, index) => header && headers.indexOf(header) !== index
  )
  if (duplicateHeaders.length)
    fileErrors.push(`Duplicate CSV header: ${duplicateHeaders[0]}.`)
  requiredHeaders.forEach((header) => {
    if (!headers.includes(header))
      fileErrors.push(`Missing required column: ${header}.`)
  })
  headers.forEach((header) => {
    if (!header) fileErrors.push('CSV headers cannot be blank.')
    else if (header === 'quantity' && channel !== 'shop')
      fileErrors.push('quantity is only supported for Shop product imports.')
    else if (unsupportedHeaders.has(header))
      fileErrors.push(
        `${header} is not supported by the existing product creation flow.`
      )
    else if (
      !requiredHeaders.includes(header as typeof requiredHeaders[number]) &&
      !optionalHeaders.includes(header as typeof optionalHeaders[number]) &&
      !(channel === 'shop' && shopOnlyHeaders.includes(header as 'quantity')) &&
      !imageUrlHeaders.includes(header)
    )
      fileErrors.push(`Unknown CSV column: ${header}.`)
  })
  if (fileErrors.length) return emptyPreview(fileErrors)
  if (records.length === 1)
    return emptyPreview(['CSV contains headers but no product rows.'])
  if (records.length - 1 > productImportLimits.rows)
    return emptyPreview([
      `CSV can contain at most ${productImportLimits.rows} product rows.`,
    ])

  const column = Object.fromEntries(
    headers.map((header, index) => [header, index])
  )
  const seen = new Set<string>()
  const rows = records.slice(1).map((record) => {
    const value = (name: string) => (record.cells[column[name]] ?? '').trim()
    const row: ProductImportRow = {
      line: record.line,
      title: value('title'),
      description: value('description'),
      priceCents: parseCad(value('price_cad')),
      category: value('category'),
      subcategory: value('subcategory') || undefined,
      condition: value('condition') || (channel === 'shop' ? 'new' : 'good'),
      fulfillment: value('fulfillment') as ProductImportRow['fulfillment'],
      paymentMethod: value('payment_method') as ListingPaymentMode,
      deliveryMethod: value('delivery_method'),
      pickupArea: value('pickup_area') || undefined,
      estimatedDeliveryFeeCents: parseCad(
        value('estimated_delivery_fee_cad') || '0'
      ),
      imageUrls: imageUrlHeaders.map((header) => value(header)).filter(Boolean),
      ...(channel === 'shop'
        ? { quantity: parseQuantity(value('quantity') || '1') }
        : {}),
      errors: [],
    }
    if (record.cells.length !== headers.length)
      row.errors.push(
        `CSV columns: expected ${headers.length} values, found ${record.cells.length}. Check commas and quotes.`
      )
    try {
      const destination = parseProductDestination({placeId:value('destination_place_id'),streetNumber:value('destination_street_number'),streetName:value('destination_street'),unit:value('destination_unit'),city:value('destination_city'),provinceCode:value('destination_province'),postalCode:value('destination_postal_code')})
      if (destination) row.destination = destination
    } catch (error) { row.errors.push(error instanceof Error ? error.message : 'Invalid Destination.') }
    validateRow(row, channel)
    const fingerprint = JSON.stringify([
      row.title.toLocaleLowerCase(),
      row.description,
      row.priceCents,
      row.category,
      row.subcategory ?? '',
      row.condition,
      row.fulfillment,
      row.paymentMethod,
      row.pickupArea ?? '',
      row.estimatedDeliveryFeeCents,
      row.deliveryMethod,
      row.destination ?? null,
      row.imageUrls,
      row.quantity ?? null,
    ])
    if (seen.has(fingerprint))
      row.errors.push(
        'Duplicate row: this product is identical to an earlier CSV row.'
      )
    else seen.add(fingerprint)
    return row
  })
  return {
    rows,
    fileErrors,
    validCount: rows.filter((row) => !row.errors.length).length,
    invalidCount: rows.filter((row) => row.errors.length).length,
    submissionBlocked: false,
  }
}

function emptyPreview(fileErrors: string[]): ProductImportPreview {
  return {
    rows: [],
    fileErrors,
    validCount: 0,
    invalidCount: 0,
    submissionBlocked: true,
  }
}

function validateRow(row: ProductImportRow, channel: ListingChannel) {
  if (!row.title || row.title.length > 120)
    row.errors.push('title: required; enter 1–120 characters.')
  if (row.description.length > 5000)
    row.errors.push(
      'description: use at most 5000 characters (blank is allowed).'
    )
  if (!Number.isSafeInteger(row.priceCents) || row.priceCents < 0)
    row.errors.push(
      'price_cad: enter a non-negative CAD amount, e.g. 29.99 (max 2 decimals).'
    )
  if (!isMarketCategory(row.category))
    row.errors.push(
      `category: "${
        row.category || '(blank)'
      }" is invalid. Choose: ${marketCategories.join(', ')}.`
    )
  if (row.subcategory && !isMarketPair(row.category, row.subcategory)) {
    const options = marketSubcategoryOptions(row.category).map(
      (item) => item.value
    )
    row.errors.push(
      `subcategory: "${row.subcategory}" does not belong to "${row.category}".${
        options.length
          ? ` Choose: ${options.join(', ')}.`
          : ' Select a valid category first.'
      }`
    )
  }
  if (!listingConditions.some((item) => item.value === row.condition))
    row.errors.push(
      'condition: use new, like-new, good, or fair (blank uses the channel default).'
    )
  else if (channel === 'shop' && row.condition !== 'new')
    row.errors.push('condition: Shop products must use new.')
  if (
    channel === 'shop' &&
    (!Number.isSafeInteger(row.quantity) ||
      (row.quantity as number) < 1 ||
      (row.quantity as number) > 10000)
  )
    row.errors.push(
      'quantity: enter a whole number from 1 to 10,000 (blank uses 1).'
    )
  if (!['DELIVERY', 'ON_CAMPUS'].includes(row.fulfillment))
    row.errors.push('fulfillment: enter DELIVERY or ON_CAMPUS.')
  if (!['in_person', 'interac_etransfer', 'uu_pay'].includes(row.paymentMethod))
    row.errors.push(
      'payment_method: enter in_person, interac_etransfer, or uu_pay.'
    )
  if (row.fulfillment === 'DELIVERY' && row.paymentMethod !== 'uu_pay')
    row.errors.push('payment_method: Delivery requires UU Pay (uu_pay).')
  if (row.fulfillment === 'DELIVERY' && !['courier', 'seller_delivery'].includes(row.deliveryMethod))
    row.errors.push('delivery_method: choose courier or seller_delivery.')
  if (row.fulfillment === 'ON_CAMPUS')
    row.errors.push(
      'fulfillment: Meeting imports require a verified Google Place and cannot be submitted from CSV.'
    )
  if (
    !Number.isSafeInteger(row.estimatedDeliveryFeeCents) ||
    row.estimatedDeliveryFeeCents < 0
  )
    row.errors.push(
      'estimated_delivery_fee_cad: enter a non-negative CAD amount with up to 2 decimals.'
    )
  if (row.pickupArea && row.pickupArea.length > 120)
    row.errors.push('pickup_area: use at most 120 characters.')
  if (!row.imageUrls.length)
    row.errors.push('Provide at least one Image URL 1–6 value.')
  if (row.imageUrls.length > 6)
    row.errors.push('Provide at most six image URLs.')
  row.imageUrls.forEach((value, index) => {
    try {
      const url = new URL(value)
      if (
        url.protocol !== 'https:' ||
        url.username ||
        url.password ||
        (url.port && url.port !== '443')
      )
        throw new Error()
    } catch {
      row.errors.push(`Image URL ${index + 1}: use a public HTTPS URL.`)
    }
  })
}

function parseCad(value: string) {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) return Number.NaN
  const [whole, fractional = ''] = value.split('.')
  const cents = Number(`${whole}${fractional.padEnd(2, '0')}`)
  return Number.isSafeInteger(cents) ? cents : Number.NaN
}

function parseQuantity(value: string) {
  if (!/^[1-9]\d*$/.test(value)) return Number.NaN
  const quantity = Number(value)
  return Number.isSafeInteger(quantity) ? quantity : Number.NaN
}

function csvLine(values: string[]) {
  return values.map((value) => `"${value.replace(/"/g, '""')}"`).join(',')
}

/** Strict RFC 4180-style local CSV reader; preserves physical start line numbers. */
function parseCsv(
  source: string,
  errors: string[]
): { cells: string[]; line: number }[] {
  const records: { cells: string[]; line: number }[] = []
  const input = source.replace(/^\uFEFF/, '')
  let row: string[] = []
  let cell = ''
  let state: 'start' | 'plain' | 'quoted' | 'afterQuote' = 'start'
  let line = 1
  let rowStart = 1
  const pushRow = () => {
    row.push(cell)
    if (row.some((value) => value.trim()))
      records.push({ cells: row, line: rowStart })
    row = []
    cell = ''
    state = 'start'
  }
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index]
    if (state === 'quoted') {
      if (char === '"' && input[index + 1] === '"') {
        cell += '"'
        index += 1
      } else if (char === '"') {
        state = 'afterQuote'
      } else if (char === '\r' && input[index + 1] === '\n') {
        cell += '\n'
        index += 1
        line += 1
      } else if (char === '\n' || char === '\r') {
        cell += '\n'
        line += 1
      } else {
        cell += char
      }
      continue
    }
    if (char === '"') {
      if (state !== 'start') {
        errors.push(
          `Line ${line}: unexpected quote inside an unquoted CSV field.`
        )
        return []
      }
      state = 'quoted'
    } else if (char === ',') {
      row.push(cell)
      cell = ''
      state = 'start'
    } else if (char === '\r' || char === '\n') {
      if (char === '\r' && input[index + 1] === '\n') index += 1
      pushRow()
      line += 1
      rowStart = line
    } else {
      if (state === 'afterQuote') {
        errors.push(`Line ${line}: unexpected text after a closing quote.`)
        return []
      }
      cell += char
      state = 'plain'
    }
  }
  if (state === 'quoted') {
    errors.push(`Line ${rowStart}: CSV has an unclosed quoted field.`)
    return []
  }
  if (cell || row.length || state === 'afterQuote') pushRow()
  return records
}
