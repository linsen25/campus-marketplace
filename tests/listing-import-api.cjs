const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')

const source = fs.readFileSync('lib/server/listing-import-batches.ts', 'utf8')
const route = fs.readFileSync('pages/api/listing-imports.ts', 'utf8')
const dialog = fs.readFileSync(
  'components/listings/product-import-dialog.tsx',
  'utf8'
)

class ListingApiError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}

const calls = []
let nextRpcError = null
const client = {
  rpc: async (name, input) => {
    calls.push({ name, input })
    return {
      data: nextRpcError
        ? null
        : {
            batchId: '10000000-0000-4000-8000-000000000001',
            status: 'ready_to_create',
            rowCount: input.p_rows.length,
          },
      error: nextRpcError,
    }
  },
}

const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2020,
  },
}).outputText
const moduleUnderTest = { exports: {} }
new Function('exports', 'require', 'module', compiled)(
  moduleUnderTest.exports,
  (request) => {
    if (request === '@/lib/listing-validation')
      return {
        ListingApiError,
        validateListingInput: (input) => ({
          ...input,
          title: input.title.trim(),
          description: input.description.trim(),
          price: input.price,
          category: input.category,
          subcategory: input.subcategory,
          condition: input.condition,
          pickupArea: input.pickupArea,
          preferredPaymentMode: input.preferredPaymentMode,
          preferredDeliveryMethod: input.preferredDeliveryMethod,
          estimatedDeliveryFeeCents: input.estimatedDeliveryFeeCents,
        }),
      }
    if (request === '@/lib/server/marketplace-auth')
      return { requireMarketplaceUser: async () => ({ id: 'owner-1' }) }
    if (request === '@/lib/supabase/server')
      return { createMarketplaceClient: () => client }
    if (request === '@/lib/server/listing-import-remote-images')
      return {
        validateImportImageUrl: (value) => {
          const url = new URL(value)
          if (url.protocol !== 'https:')
            throw new ListingApiError('Image URLs must use HTTPS.')
          return url.toString()
        },
      }
    if (request === '@/lib/server/supabase-listings-repository') return {}
    throw new Error(`Unexpected import: ${request}`)
  },
  moduleUnderTest
)

const { createListingImportBatch } = moduleUnderTest.exports
const row = {
  line: 2,
  title: 'CSV product',
  description: 'Delivery listing',
  priceCents: 1200,
  category: 'Textbooks & School',
  condition: 'good',
  fulfillment: 'DELIVERY',
  paymentMethod: 'uu_pay',
  deliveryMethod: 'courier',
  estimatedDeliveryFeeCents: 0,
  imageUrls: ['https://images.example.com/product.jpg'],
}

;(async () => {
  const result = await createListingImportBatch(
    {
      channel: 'resale',
      actionId: '10000000-0000-4000-8000-000000000002',
      rows: [row],
    },
    {}
  )
  assert.equal(result.rowCount, 1)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].name, 'marketplace_create_listing_import_batch')
  assert.deepEqual(calls[0].input.p_rows[0].imageUrls, row.imageUrls)
  assert.equal(calls[0].input.p_rows[0].deliveryMethod, 'courier')
  assert.equal(calls[0].input.p_rows[0].paymentMethod, 'uu_pay')

  await createListingImportBatch(
    {
      channel: 'shop',
      actionId: '10000000-0000-4000-8000-000000000005',
      rows: [{ ...row, condition: 'new', quantity: 5 }],
    },
    {}
  )
  assert.equal(
    calls.at(-1).name,
    'marketplace_create_shop_listing_import_batch'
  )
  assert.equal(calls.at(-1).input.p_rows[0].quantity, 5)

  await assert.rejects(
    createListingImportBatch(
      {
        channel: 'resale',
        actionId: '10000000-0000-4000-8000-000000000006',
        rows: [{ ...row, quantity: 1 }],
      },
      {}
    ),
    /Quantity is only supported/i
  )

  await assert.rejects(
    createListingImportBatch(
      {
        channel: 'resale',
        actionId: '10000000-0000-4000-8000-000000000003',
        rows: [{ ...row, errors: [] }],
      },
      {}
    ),
    /unsupported fields/i
  )

  nextRpcError = { code: '42501', message: 'Owned Shop required.' }
  await assert.rejects(
    createListingImportBatch(
      {
        channel: 'shop',
        actionId: '10000000-0000-4000-8000-000000000004',
        rows: [{ ...row, condition: 'new' }],
      },
      {}
    ),
    /approved Shop operator/i
  )
  nextRpcError = null

  assert.match(route, /createListingImportBatch\(req\.body, context\)/)
  assert.match(
    dialog,
    /rows: importableRows\.map\(\(row\) => \(\{[\s\S]*imageUrls: row\.imageUrls/
  )
  assert.doesNotMatch(dialog, /rows: preview\.rows,/)
  assert.match(
    source,
    /marketplace_record_listing_import_row[\s\S]*marketplace_initialize_listing_import_inventory/,
    'Shop row identity must be recorded before inventory initialization.'
  )
  assert.match(
    source,
    /Owned Shop import row required[\s\S]*could not be linked to its product/,
    'Row-stage ownership errors need a row-specific user message.'
  )
  assert.match(
    dialog,
    /const hasValidationErrors[\s\S]*const canImport = Boolean\(importableRows\.length && !hasValidationErrors\)/,
    'Rows with CSV validation errors must not offer a partial import.'
  )
  assert.match(
    dialog,
    /const returnToUpload[\s\S]*setBatchId\(null\)[\s\S]*setResults\(\{\}\)/,
    'Validation retry must discard preview-only state before a corrected CSV.'
  )
  assert.match(dialog, /Retry failed \(\{failedRowCount\}\)/)
  console.log(
    'PASS listing import batch API payload: imageUrls accepted; preview-only fields rejected before RPC.'
  )
})().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
