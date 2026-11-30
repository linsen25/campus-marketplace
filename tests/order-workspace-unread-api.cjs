// No network: verifies the dedicated endpoint only reaches the two bounded
// unread RPCs and rejects client-selected identities or workspace aliases.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

const cache = new Map()
let calls = []
let authenticated = true
let sameOrigin = true
let rpcError = null
function load(file) {
  const full = path.resolve(file)
  if (cache.has(full)) return cache.get(full)
  const module = { exports: {} }
  cache.set(full, module.exports)
  const code = ts.transpileModule(fs.readFileSync(full, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText
  new Function('require', 'module', 'exports', code)(
    (name) => {
      const ApiError = () => load('lib/listing-validation.ts').ListingApiError
      if (name === '@/lib/server/financial-capabilities-service')
        return { requireFinancialEnvironment() {} }
      if (name === '@/lib/server/marketplace-auth')
        return {
          async requireMarketplaceUser() {
            if (!authenticated) throw new (ApiError())('Sign in.', 401)
          },
          requireSameOriginWrite() {
            if (!sameOrigin) throw new (ApiError())('Origin rejected.', 403)
          },
        }
      if (name === '@/lib/supabase/server')
        return {
          createMarketplaceClient() {
            return {
              async rpc(name, params) {
                calls.push({ name, params })
                return { data: { purchases: 2, sales: 1 }, error: rpcError }
              },
            }
          },
        }
      return name.startsWith('@/') ? load(name.slice(2) + '.ts') : require(name)
    },
    module,
    module.exports
  )
  cache.set(full, module.exports)
  return module.exports
}
const handler = load('pages/api/orders/unread.ts').default
async function request(method, query = {}, body = {}) {
  const response = {
    headers: {},
    setHeader(key, value) {
      this.headers[key] = value
    },
    status(code) {
      this.code = code
      return this
    },
    json(value) {
      this.body = value
      return this
    },
  }
  calls = []
  await handler({ method, query, body, headers: {} }, response)
  assert.equal(response.headers['Cache-Control'], 'private, no-store')
  return response
}
async function main() {
  let response = await request('GET')
  assert.equal(response.code, 200)
  assert.deepEqual(calls, [
    { name: 'marketplace_order_workspace_unread', params: {} },
  ])
  response = await request('POST', {}, { workspace: 'sales' })
  assert.equal(response.code, 200)
  assert.deepEqual(calls, [
    {
      name: 'marketplace_mark_order_workspace_read',
      params: { p_workspace: 'sales' },
    },
  ])
  response = await request(
    'POST',
    {},
    { workspace: 'selling', userId: 'forged' }
  )
  assert.equal(response.code, 400)
  assert.equal(calls.length, 0)
  response = await request('POST', {}, { workspace: 'selling' })
  assert.equal(response.code, 400)
  assert.equal(calls.length, 0)
  sameOrigin = false
  response = await request('POST', {}, { workspace: 'purchases' })
  assert.equal(response.code, 403)
  sameOrigin = true
  authenticated = false
  response = await request('GET')
  assert.equal(response.code, 401)
  authenticated = true
  rpcError = { code: '42501' }
  response = await request('GET')
  assert.equal(response.code, 403)
  rpcError = null
  response = await request('PATCH')
  assert.equal(response.code, 405)
  console.log(
    'PASS order workspace unread API validation, CSRF, identity, and bounded RPC contract'
  )
}
main().catch((error) => {
  console.error(error.stack || error.message)
  process.exitCode = 1
})
