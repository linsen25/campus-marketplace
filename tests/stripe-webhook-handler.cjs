const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

class ListingApiError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}

function load(receiveStripeEvent) {
  const file = path.resolve('lib/server/stripe-webhook-handler.ts')
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText
  const compiled = { exports: {} }
  new Function('require', 'module', 'exports', code)(
    (name) => {
      if (name === '@/lib/listing-validation') return { ListingApiError }
      if (name === '@/lib/server/stripe-setup') return { receiveStripeEvent }
      return require(name)
    },
    compiled,
    compiled.exports
  )
  return compiled.exports
}

function response() {
  return {
    headers: {},
    statusCode: null,
    body: undefined,
    setHeader(key, value) {
      this.headers[key] = value
    },
    status(code) {
      this.statusCode = code
      return this
    },
    json(value) {
      this.body = value
      return this
    },
    end() {
      return this
    },
  }
}

function request({ method = 'POST', signature, chunks = [] } = {}) {
  return {
    method,
    headers: signature === undefined ? {} : { 'stripe-signature': signature },
    async *[Symbol.asyncIterator]() {
      yield* chunks
    },
  }
}

async function main() {
  const calls = []
  const { stripeWebhookHandler } = load(async (body, signature, channel) => {
    calls.push({ body: Buffer.from(body), signature, channel })
  })
  const handler = stripeWebhookHandler('platform')

  let res = response()
  await handler(request({ method: 'GET' }), res)
  assert.equal(res.statusCode, 405)
  assert.equal(calls.length, 0)

  res = response()
  await handler(request({ chunks: [Buffer.from('{}')] }), res)
  assert.equal(res.statusCode, 400)
  assert.equal(res.body.error, 'Invalid Stripe event.')
  assert.equal(calls.length, 0)

  res = response()
  await handler(
    request({
      signature: 'sig_test',
      chunks: [Buffer.alloc(262145)],
    }),
    res
  )
  assert.equal(res.statusCode, 413)
  assert.equal(res.body.error, 'Event too large.')
  assert.equal(calls.length, 0)

  res = response()
  await handler(
    request({
      signature: 'sig_test',
      chunks: [Buffer.from('{'), Buffer.from('}')],
    }),
    res
  )
  assert.equal(res.statusCode, 200)
  assert.deepEqual(res.body, { received: true })
  assert.equal(res.headers['Cache-Control'], 'no-store')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].body.toString('utf8'), '{}')
  assert.equal(calls[0].signature, 'sig_test')
  assert.equal(calls[0].channel, 'platform')

  const failing = load(async () => {
    throw new ListingApiError('Invalid Stripe event.', 400)
  }).stripeWebhookHandler('connected')
  res = response()
  await failing(
    request({ signature: 'sig_test', chunks: [Buffer.from('{}')] }),
    res
  )
  assert.equal(res.statusCode, 400)
  assert.equal(res.body.error, 'Invalid Stripe event.')
  console.log(
    'PASS Stripe webhook handler method/signature/size boundaries, raw-body forwarding, durable-receiver result and error mapping'
  )
}

main().catch((error) => {
  console.error(error.stack || error.message)
  process.exitCode = 1
})
