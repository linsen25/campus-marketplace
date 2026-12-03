const assert = require('assert')
const fs = require('fs')
const ts = require('typescript')

const source = fs.readFileSync('lib/product-import-csv.ts', 'utf8')
const dialog = fs.readFileSync(
  'components/listings/product-import-dialog.tsx',
  'utf8'
)
const dropdown = fs.readFileSync(
  'components/listings/product-action-dropdown.tsx',
  'utf8'
)

assert(source.includes("'expectedImageCount'") === false)
assert(source.includes("'status'"), 'unsupported status must be rejected')
assert(source.includes('image url ${index + 1}'))
assert(source.includes('Provide at least one Image URL 1–6 value.'))
assert(source.includes('Meeting imports require a verified Google Place'))
assert(source.includes('submissionBlocked: false'))
assert(
  source.includes('`\\uFEFF${'),
  'template must include an Excel-safe UTF-8 BOM'
)
assert(source.includes('value.replace(/"/g'), 'template must escape CSV quotes')
assert(source.includes('productImportLimits'))
assert(dialog.includes('Import results'))
assert(dialog.includes('Import ${importableRows.length} product'))
assert(!dialog.includes('Add images & confirm'))
assert(!dialog.includes('uploadListingImage'))
assert(dialog.includes('Retry failed'))
assert(dialog.includes('CSV validation failed.'))
assert(dialog.includes('Retry'))
assert(dialog.includes('hasValidationErrors'))
assert(dialog.includes('Retry failed ({failedRowCount})'))
assert(!dropdown.includes('Download Data Template'))
assert(dropdown.includes('onImport'))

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
    if (request === '@/lib/product-destination') {
      const load = (file) => {
        const m = {exports:{}}
        const source = ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText
        new Function('require','module','exports',source)(n=>n==='@/lib/delivery-destination'?load('lib/delivery-destination.ts'):require(n),m,m.exports)
        return m.exports
      }
      return load('lib/product-destination.ts')
    }
    if (request === '@/lib/listing-metadata')
      return {
        listingConditions: [
          { value: 'new' },
          { value: 'like-new' },
          { value: 'good' },
          { value: 'fair' },
        ],
      }
    if (request === '@/lib/market-taxonomy')
      return {
        marketCategories: ['Textbooks & School'],
        marketSubcategoryOptions: (category) =>
          category === 'Textbooks & School' ? [{ value: 'Textbooks' }] : [],
        isMarketCategory: (value) => value === 'Textbooks & School',
        isMarketPair: (category, subcategory) =>
          category === 'Textbooks & School' && subcategory === 'Textbooks',
      }
    throw new Error(`Unexpected import: ${request}`)
  },
  moduleUnderTest
)
const { previewProductImportCsv, productImportTemplate } =
  moduleUnderTest.exports
const valid = previewProductImportCsv(
  'title,description,price_cad,category,condition,fulfillment,payment_method,delivery_method,subcategory,Image URL 1\r\n"Book, volume 1","Two lines\nare allowed",12.50,"Textbooks & School",good,DELIVERY,uu_pay,courier,Textbooks,https://images.example.com/book.jpg',
  'resale'
)
assert.equal(valid.fileErrors.length, 0)
assert.equal(valid.validCount, 1)
assert.equal(valid.rows[0].priceCents, 1250)
assert.equal(valid.rows[0].description, 'Two lines\nare allowed')
assert.deepEqual(valid.rows[0].imageUrls, [
  'https://images.example.com/book.jpg',
])
const invalid = previewProductImportCsv(
  'title,description,price_cad,category,condition,fulfillment,payment_method,delivery_method,Image URL 1\nX,Description,5,Textbooks & School,good,DELIVERY,in_person,courier,https://images.example.com/book.jpg',
  'resale'
)
assert.match(invalid.rows[0].errors.join(' '), /Delivery requires UU Pay/)
assert.equal(productImportTemplate('shop').charCodeAt(0), 0xfeff)
for (const channel of ['shop', 'resale']) {
  const roundTrip = previewProductImportCsv(
    productImportTemplate(channel),
    channel
  )
  assert.deepEqual(roundTrip.fileErrors, [])
  assert.equal(roundTrip.validCount, 1)
}
const shopQuantity = previewProductImportCsv(
  'title,description,price_cad,category,condition,fulfillment,payment_method,delivery_method,quantity,Image URL 1\nBook,,20,Textbooks & School,new,DELIVERY,uu_pay,courier,5,https://images.example.com/book.jpg',
  'shop'
)
assert.equal(shopQuantity.validCount, 1)
assert.equal(shopQuantity.rows[0].quantity, 5)
const shopQuantityDefault = previewProductImportCsv(
  'title,description,price_cad,category,condition,fulfillment,payment_method,delivery_method,quantity,Image URL 1\nBook,,20,Textbooks & School,new,DELIVERY,uu_pay,courier,,https://images.example.com/book.jpg',
  'shop'
)
assert.equal(shopQuantityDefault.rows[0].quantity, 1)
for (const quantity of ['0', '-1', '1.5', 'abc', '10001']) {
  const result = previewProductImportCsv(
    `title,description,price_cad,category,condition,fulfillment,payment_method,delivery_method,quantity,Image URL 1\nBook,,20,Textbooks & School,new,DELIVERY,uu_pay,courier,${quantity},https://images.example.com/book.jpg`,
    'shop'
  )
  assert.match(result.rows[0].errors.join(' '), /quantity:/)
}
assert.match(
  previewProductImportCsv(
    'title,description,price_cad,category,condition,fulfillment,payment_method,delivery_method,quantity,Image URL 1\nBook,,20,Textbooks & School,good,DELIVERY,uu_pay,courier,1,https://images.example.com/book.jpg',
    'resale'
  ).fileErrors.join(' '),
  /only supported for Shop/
)
const defaults = previewProductImportCsv(
  'title,description,price_cad,category,condition,fulfillment,payment_method,delivery_method,Image URL 1\nBook,,20,Textbooks & School,,DELIVERY,uu_pay,courier,https://images.example.com/book.jpg',
  'resale'
)
assert.equal(defaults.validCount, 1)
assert.equal(defaults.rows[0].condition, 'good')
assert.equal(
  previewProductImportCsv(
    'title,description,price_cad,category,condition,fulfillment,payment_method,delivery_method,Image URL 1\nBook,,20,Textbooks & School,,DELIVERY,uu_pay,courier,https://images.example.com/book.jpg',
    'shop'
  ).rows[0].condition,
  'new'
)
const missing = previewProductImportCsv('title,price_cad\nBook,20', 'shop')
assert.match(missing.fileErrors.join(' '), /Missing required column: category/)
const mismatched = previewProductImportCsv(
  'title,description,price_cad,category,condition,fulfillment,payment_method,delivery_method,Image URL 1\nBook,,20,Textbooks & School,new,DELIVERY,https://images.example.com/book.jpg',
  'shop'
)
assert.match(mismatched.rows[0].errors.join(' '), /CSV columns:/)
const multiline = previewProductImportCsv(
  'title,description,price_cad,category,condition,fulfillment,payment_method,delivery_method,Image URL 1\n"Book","two\nlines",20,Textbooks & School,good,DELIVERY,uu_pay,courier,https://images.example.com/book.jpg\nOther,,20,Textbooks & School,good,DELIVERY,uu_pay,courier,https://images.example.com/other.jpg',
  'resale'
)
assert.equal(multiline.rows[1].line, 4)
assert.match(
  previewProductImportCsv(
    'title,description,price_cad,category,condition,fulfillment,payment_method,delivery_method,Image URL 1\n"Book"bad,,20,Textbooks & School,good,DELIVERY,uu_pay,courier,https://images.example.com/book.jpg',
    'resale'
  ).fileErrors.join(' '),
  /unexpected text after a closing quote/
)
const overlarge = previewProductImportCsv(
  'title,description,price_cad,category,condition,fulfillment,payment_method,delivery_method,Image URL 1\nBook,,999999999999999999999999,Textbooks & School,good,DELIVERY,uu_pay,courier,https://images.example.com/book.jpg',
  'resale'
)
assert.match(overlarge.rows[0].errors.join(' '), /price_cad:/)
const sameTitleDifferentDelivery = previewProductImportCsv(
  'title,description,price_cad,category,condition,fulfillment,payment_method,delivery_method,Image URL 1\nBook,,20,Textbooks & School,good,DELIVERY,uu_pay,courier,https://images.example.com/book.jpg\nBook,,20,Textbooks & School,good,DELIVERY,uu_pay,seller_delivery,https://images.example.com/book.jpg',
  'resale'
)
assert.equal(sameTitleDifferentDelivery.validCount, 2)
const missingImage = previewProductImportCsv(
  'title,description,price_cad,category,condition,fulfillment,payment_method\nBook,,20,Textbooks & School,good,DELIVERY,uu_pay,courier',
  'resale'
)
assert.match(missingImage.rows[0].errors.join(' '), /at least one Image URL/)
const insecureImage = previewProductImportCsv(
  'title,description,price_cad,category,condition,fulfillment,payment_method,delivery_method,Image URL 1\nBook,,20,Textbooks & School,good,DELIVERY,uu_pay,courier,http://127.0.0.1/image.jpg',
  'resale'
)
assert.match(insecureImage.rows[0].errors.join(' '), /public HTTPS URL/)

console.log('PASS product CSV template and local-only validation contract')
