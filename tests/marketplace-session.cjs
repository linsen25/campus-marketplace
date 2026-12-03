// SDK/cookie contract checks with a mocked Auth transport, not a live email test.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const cache = new Map()
function load(file) {
  const full = path.resolve(file)
  if (cache.has(full)) return cache.get(full)
  const code = ts.transpileModule(fs.readFileSync(full, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText
  const module = { exports: {} }
  new Function('require', 'module', 'exports', code)(
    (name) =>
      name.startsWith('@/') ? load(name.slice(2) + '.ts') : require(name),
    module,
    module.exports
  )
  cache.set(full, module.exports)
  return module.exports
}
async function main() {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:54321'
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'public-test-key'
  process.env.NODE_ENV = 'production'
  const user = {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'test@uwo.ca',
    email_confirmed_at: new Date().toISOString(),
    aud: 'authenticated',
    role: 'authenticated',
    app_metadata: { provider: 'email' },
    user_metadata: {},
  }
  const operator = {
    ...user,
    id: '22222222-2222-4222-8222-222222222222',
    email: 'operator_fixture@admin.uu.invalid',
    role: 'uu_admin_operator',
  }
  const token = (expired = false, identity = user) =>
    [
      Buffer.from('{"alg":"HS256"}').toString('base64url'),
      Buffer.from(
        JSON.stringify({
          sub: identity.id,
          role: identity.role,
          exp: Math.floor(Date.now() / 1000) + (expired ? -60 : 3600),
          iat: Math.floor(Date.now() / 1000) - 100,
          aud: 'authenticated',
        })
      ).toString('base64url'),
      Buffer.from('test-signature').toString('base64url'),
    ].join('.')
  let expired = false
  let refreshes = 0
  global.fetch = async (url, options = {}) => {
    const pathname = new URL(url).pathname
    const json = (data) =>
      new Response(JSON.stringify(data), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    if (pathname.endsWith('/otp')) return json({})
    if (pathname.endsWith('/verify'))
      return json({
        access_token: token(expired),
        refresh_token: 'test-refresh',
        token_type: 'bearer',
        expires_in: expired ? -60 : 3600,
        user,
      })
    if (pathname.endsWith('/token')) {
      const grant = new URL(url).searchParams.get('grant_type')
      const body = JSON.parse(options.body || '{}')
      let identity
      if (grant === 'password') {
        assert.equal(body.email, operator.email)
        assert.equal(body.password, 'synthetic-fixture')
        identity = operator
      } else {
        assert.equal(grant, 'refresh_token')
        refreshes++
        assert(['test-refresh', 'rotated-refresh', 'operator-refresh'].includes(body.refresh_token))
        identity = body.refresh_token === 'operator-refresh' ? operator : user
      }
      return json({
        access_token: token(false, identity),
        refresh_token: identity === operator ? 'operator-refresh' : 'rotated-refresh',
        token_type: 'bearer',
        expires_in: 3600,
        user: identity,
      })
    }
    if (pathname.endsWith('/user')) {
      const auth = new Headers(options.headers).get('authorization')
      assert(auth?.startsWith('Bearer '))
      const claims = JSON.parse(Buffer.from(auth.slice(7).split('.')[1], 'base64url').toString())
      const identity = [user, operator].find(u => u.id === claims.sub)
      assert(identity, 'Unknown mocked identity')
      return json(identity)
    }
    if (pathname.endsWith('/logout')) return new Response(null, { status: 204 })
    if (pathname.endsWith('/profiles'))
      return json({ id: user.id, display_name: 'Test member' })
    throw new Error('Unexpected Auth mock request: ' + url)
  }
  const { createMarketplaceClient, createAdminClient } = load('lib/supabase/server.ts')
  const { requireMarketplaceUser, requireSameOriginWrite } = load(
    'lib/server/marketplace-auth.ts'
  )
  const cookies = new Map()
  function context() {
    const headers = new Map()
    return {
      req: {
        headers: {
          host: 'marketplace.test',
          cookie: Array.from(cookies, ([k, v]) => `${k}=${v}`).join('; '),
        },
      },
      res: {
        getHeader: (name) => headers.get(name),
        setHeader: (name, value) => headers.set(name, value),
      },
      headers,
    }
  }
  function remember(ctx) {
    const headers = ctx.headers.get('Set-Cookie') || []
    for (const header of headers) {
      assert(/HttpOnly/i.test(header))
      assert(/SameSite=Lax/i.test(header))
      assert(/Secure/i.test(header))
      const [name, value] = header.split(';')[0].split('=')
      if (/Max-Age=0/i.test(header)) cookies.delete(name)
      else cookies.set(name, value)
    }
    assert(/no-store/.test(ctx.headers.get('Cache-Control')))
  }
  await assert.rejects(
    requireMarketplaceUser(createMarketplaceClient(context())),
    (error) => error.status === 401
  )
  let ctx = context(),
    client = createMarketplaceClient(ctx)
  assert.equal(
    (await client.auth.signInWithOtp({ email: user.email })).error,
    null
  )
  assert.equal(
    (
      await client.auth.verifyOtp({
        email: user.email,
        token: '123456',
        type: 'email',
      })
    ).error,
    null
  )
  remember(ctx)
  assert(cookies.size > 0)
  ctx = context()
  client = createMarketplaceClient(ctx)
  assert.equal((await requireMarketplaceUser(client)).id, user.id)
  assert.equal((await client.auth.signOut({ scope: 'local' })).error, null)
  remember(ctx)
  assert.equal(cookies.size, 0)
  expired = true
  ctx = context()
  client = createMarketplaceClient(ctx)
  await client.auth.verifyOtp({
    email: user.email,
    token: '123456',
    type: 'email',
  })
  remember(ctx)
  ctx = context()
  client = createMarketplaceClient(ctx)
  await requireMarketplaceUser(client)
  remember(ctx)
  assert(refreshes > 0)
  // UU supports verified ordinary email addresses as well as Western addresses.
  user.email = 'outside@example.com'
  assert.equal((await requireMarketplaceUser(client)).id, user.id)
  user.email_confirmed_at = null
  await assert.rejects(requireMarketplaceUser(client), error => error.status === 403)
  user.email_confirmed_at = new Date().toISOString()
  user.email = 'invalid-email'
  await assert.rejects(requireMarketplaceUser(client), error => error.status === 403)
  user.email = 'outside@example.com'
  assert.throws(() =>
    requireSameOriginWrite({
      headers: {
        host: 'marketplace.test',
        origin: 'https://evil.test',
        'x-marketplace-request': '1',
      },
    })
  )
  assert.throws(() =>
    requireSameOriginWrite({ headers: { host: 'marketplace.test' } })
  )
  requireSameOriginWrite({
    headers: {
      host: 'marketplace.test',
      origin: 'https://marketplace.test',
      'x-marketplace-request': '1',
    },
  })
  // Use the actual installed SSR SDK against the same mocked transport. No real credentials.
  cookies.clear()
  process.env.APP_ENV = 'uu'
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://uqhyjpjiznpgomuizfqe.supabase.co'
  expired = false
  user.email = 'normal@uwo.ca'
  user.role = 'authenticated'
  ctx = context()
  await createMarketplaceClient(ctx).auth.verifyOtp({email:user.email,token:'123456',type:'email'})
  remember(ctx)
  const marketCookies = new Map(cookies)
  assert(marketCookies.size > 0)
  const {requireAdminUser}=load('lib/server/admin-auth.ts')
  await assert.rejects(requireAdminUser(createAdminClient(context())),e=>e.status===401)
  await assert.rejects(requireAdminUser(createMarketplaceClient(context())),e=>e.status===403)
  ctx = context()
  const adminClient = createAdminClient(ctx)
  assert.equal((await adminClient.auth.signInWithPassword({email:operator.email,password:'synthetic-fixture'})).error,null)
  const newCookies = ctx.headers.get('Set-Cookie') || []
  assert(newCookies.length > 0 && newCookies.every(x=>x.startsWith('uu-admin-auth-v1=') || /^uu-admin-auth-v1\.\d+=/.test(x)))
  remember(ctx)
  for (const [k,v] of marketCookies) assert.equal(cookies.get(k),v)
  assert.equal((await requireAdminUser(createAdminClient(context()))).id,operator.id)
  assert.equal((await requireMarketplaceUser(createMarketplaceClient(context()))).id,user.id)
  await assert.rejects(requireMarketplaceUser(createAdminClient(context())),e=>e.status===403)
  await assert.rejects(requireAdminUser(createMarketplaceClient(context())),e=>e.status===403)
  ctx=context()
  assert.equal((await createAdminClient(ctx).auth.signOut({scope:'local'})).error,null)
  remember(ctx)
  assert.deepEqual(cookies,marketCookies)
  await assert.rejects(requireAdminUser(createAdminClient(context())),e=>e.status===401)
  assert.equal((await requireMarketplaceUser(createMarketplaceClient(context()))).id,user.id)
  // Also prove Marketplace logout leaves the separate Admin identity intact.
  ctx=context()
  assert.equal((await createAdminClient(ctx).auth.signInWithPassword({email:operator.email,password:'synthetic-fixture'})).error,null)
  remember(ctx)
  const adminCookies = new Map([...cookies].filter(([name])=>/^uu-admin-auth-v1(?:\.\d+)?$/.test(name)))
  assert(adminCookies.size > 0)
  ctx=context()
  assert.equal((await createMarketplaceClient(ctx).auth.signOut({scope:'local'})).error,null)
  remember(ctx)
  assert.deepEqual(cookies,adminCookies)
  assert.equal((await requireAdminUser(createAdminClient(context()))).id,operator.id)
  await assert.rejects(requireMarketplaceUser(createMarketplaceClient(context())),e=>e.status===401)
  console.log('PASS independent administrator SDK cookie scope, two different actor IDs, both logout directions and cross-role guards (Auth mocked)')
  console.log(
    'PASS: SDK OTP/session cookie contract, HttpOnly/Secure/SameSite, no-store, session reload, refresh rotation, sign-out cookie removal, verified-email check (Western and ordinary email accepted, unverified and malformed rejected), and cross-origin request rejection (Auth transport mocked).'
  )
}
main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
