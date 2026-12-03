// Real Supabase SDK with a mocked HTTP transport: no live mail or credentials.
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
  const user = {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'test@uwo.ca',
    email_confirmed_at: new Date().toISOString(),
    aud: 'authenticated',
    role: 'authenticated',
    app_metadata: {},
    user_metadata: {},
    identities: [{ id: 'test' }],
  }
  const token = [
    Buffer.from('{"alg":"HS256"}').toString('base64url'),
    Buffer.from(
      JSON.stringify({
        sub: user.id,
        exp: Math.floor(Date.now() / 1000) + 3600,
      })
    ).toString('base64url'),
    'test-signature',
  ].join('.')
  const session = {
    access_token: token,
    refresh_token: 'test-refresh',
    token_type: 'bearer',
    expires_in: 3600,
    user,
  }
  let failure = null
  let storedLoginPassword = null
  let passwordFailure = null
  let pendingProofFailure = false
  let resumableResult = true
  let usernameFailure = false
  const calls = []
  global.fetch = async (url, options = {}) => {
    const pathname = new URL(url).pathname
    const input = options.body ? JSON.parse(options.body) : null
    calls.push({ pathname, input, method: options.method })
    const json = (data, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: {
          'Content-Type': 'application/json',
          'X-Supabase-Api-Version': '2024-01-01',
        },
      })
    if (
      passwordFailure &&
      pathname.endsWith('/user') &&
      options.method === 'PUT'
    )
      return json(passwordFailure.body, passwordFailure.status)
    if (
      failure &&
      pathname.startsWith('/auth/') &&
      !pathname.endsWith('/logout')
    )
      return json(failure.body, failure.status)
    if (pathname.endsWith('/rpc/marketplace_correct_pending_username'))
      return pendingProofFailure
        ? json({ code: '42501', message: 'Pending signup unavailable.' }, 403)
        : json(null)
    if (pathname.endsWith('/rpc/marketplace_pending_signup_resumable'))
      return json(resumableResult)
    if (pathname.endsWith('/rpc/marketplace_username_available'))
      return json(true)
    if (
      usernameFailure &&
      pathname.endsWith('/rpc/marketplace_confirm_username')
    )
      return json(
        {
          code: '23514',
          message: 'Use the username associated with this verification.',
        },
        400
      )
    if (pathname.endsWith('/rpc/marketplace_confirm_username'))
      return json(null)
    if (pathname.endsWith('/profiles'))
      return json({ id: user.id, display_name: 'Test_member' })
    if (pathname.endsWith('/signup')) return json(user)
    if (pathname.endsWith('/otp')) {
      assert.equal(
        input.create_user,
        false,
        'Legacy OTP must never create an Auth user'
      )
      assert(
        !input.data?.username,
        'Compatibility login must not invent a username'
      )
      return input.email === user.email
        ? json({})
        : json(
            { code: 'otp_disabled', msg: 'Signups not allowed for otp' },
            400
          )
    }
    if (pathname.endsWith('/resend') || pathname.endsWith('/recover'))
      return json({})
    if (pathname.endsWith('/token') && storedLoginPassword !== null && input.password !== storedLoginPassword)
      return json({ code: 'invalid_credentials', msg: 'Invalid login credentials' }, 400)
    if (pathname.endsWith('/token') || pathname.endsWith('/verify'))
      return json(session)
    if (pathname.endsWith('/user')) return json(user)
    if (pathname.endsWith('/logout')) return new Response(null, { status: 204 })
    throw new Error('Unexpected request ' + pathname)
  }
  const handler = load('pages/api/auth/[action].ts').default
  async function request(action, body = {}, headers = {}) {
    const responseHeaders = new Map()
    const res = {
      statusCode: 200,
      getHeader: (n) => responseHeaders.get(n),
      setHeader: (n, v) => responseHeaders.set(n, v),
      status(n) {
        this.statusCode = n
        return this
      },
      json(data) {
        this.body = data
        return this
      },
    }
    await handler(
      {
        method: ['session', 'pending-signup-state'].includes(action)
          ? 'GET'
          : 'POST',
        query: { action },
        body,
        headers: {
          host: 'localhost:3100',
          origin: 'http://localhost:3100',
          'x-marketplace-request': '1',
          ...headers,
        },
      },
      res
    )
    return { ...res, headers: responseHeaders }
  }
  const input = {
    email: user.email,
    password: 'Password1!',
    agreement: true,
    username: 'Test_member',
    code: '123456',
  }
  const { passwordRules, validSignupPassword } = load('lib/auth-password.ts')
  assert.deepEqual(
    passwordRules.map((r) => r.label),
    ['8+ characters, no spaces', '1 uppercase letter', '1 number', '1 symbol']
  )
  assert(validSignupPassword('PASSWORD1!')) // Lowercase is not an invented rule.
  assert(validSignupPassword('11111111A!'))
  assert(passwordRules.every((rule) => rule.test('11111111A!')))
  for (const password of ['Ab1!', 'password1!', 'Password!!', 'Password12'])
    assert(!validSignupPassword(password))
  for (const body of [
    { ...input, email: 'not-an-email' },
    { ...input, password: 'short' },
    { ...input, agreement: false },
  ]) {
    const before = calls.length
    assert.equal((await request('signup-code', body)).statusCode, 400)
    assert.equal(calls.length, before, 'Invalid signup must not reach Supabase')
  }
  assert.equal(
    (await request('signup-code', { ...input, email: 'member@example.com' }))
      .statusCode,
    200,
    'A confirmed ordinary email may start signup; UWO identity is separate'
  )
  const beforeWrongOrigin = calls.length
  assert.equal(
    (
      await request('signup-code', input, {
        host: '127.0.0.1:3112',
        origin: 'http://localhost:3000',
      })
    ).statusCode,
    403
  )
  assert.equal(
    calls.length,
    beforeWrongOrigin,
    'Cross-port/origin signup rejected before provider'
  )
  const beforeFreshSend = calls.length
  assert.equal((await request('signup-code', input)).statusCode, 200)
  assert.equal(
    calls.slice(beforeFreshSend).filter((c) => c.pathname === '/auth/v1/signup')
      .length,
    1
  )
  assert.equal(
    calls.slice(beforeFreshSend).filter((c) => c.pathname === '/auth/v1/resend')
      .length,
    0
  )
  assert.equal(calls.at(-1).input.password, input.password)
  for (const password of ['11111111A!', 'Abcdefg1?']) {
    assert.equal(
      (await request('signup-code', { ...input, password })).statusCode,
      200
    )
    assert.equal(
      calls.at(-1).input.password,
      password,
      'SDK receives password unchanged'
    )
  }
  // The existing no-whitespace policy must reject these before any provider call.
  for (const password of [' Abcdefg1! ', 'Abcd efg1!', 'Abcd\tefg1!', 'Abcd\u3000efg1!']) {
    assert.equal(validSignupPassword(password), false)
    const before = calls.length
    assert.equal((await request('signup-code', { ...input, password })).statusCode, 400)
    assert.equal(calls.length, before, 'Whitespace rejection must not reach Supabase')
  }
  const { pending_signup_ticket: pendingTicket, ...signupMetadata } =
    calls.at(-1).input.data
  assert.equal(/^[0-9a-f]{64}$/.test(pendingTicket), true)
  assert.deepEqual(
    signupMetadata,
    {
      username: input.username,
      display_name: input.username,
      marketplace_signup: true,
    },
    'Real SDK sends username in Auth user metadata'
  )
  const beforeMissingPending = calls.length
  assert.equal((await request('resend-signup', input)).statusCode, 403)
  assert.equal(
    calls.length,
    beforeMissingPending,
    'Missing pending proof never reaches provider resend'
  )
  const correctionCookie = {
    cookie: 'marketplace-pending-signup=' + 'a'.repeat(64),
  }
  assert.equal(
    (await request('correct-signup-username', input)).statusCode,
    403
  )
  process.env.APP_ENV = 'uu'
  process.env.NEXT_PUBLIC_SUPABASE_URL =
    'https://uqhyjpjiznpgomuizfqe.supabase.co'
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'sb_publishable_unit'
  process.env.SUPABASE_SECRET_KEY = ''
  assert.equal(
    (await request('correct-signup-username', input, correctionCookie))
      .statusCode,
    503
  )
  process.env.SUPABASE_SECRET_KEY = 'invalid-secret-key'
  assert.equal(
    (await request('correct-signup-username', input, correctionCookie))
      .statusCode,
    503
  )
  process.env.SUPABASE_SECRET_KEY = 'sb_secret_unit'
  const beforeProbe = calls.length
  const missingProbe = await request('pending-signup-state')
  assert.deepEqual(missingProbe.body, { resumable: false })
  assert.equal(calls.length, beforeProbe)
  assert.equal(missingProbe.getHeader('Cache-Control'), 'private, no-store')
  assert.deepEqual(
    (
      await request(
        'pending-signup-state',
        {},
        { cookie: 'marketplace-pending-signup=tampered' }
      )
    ).body,
    { resumable: false }
  )
  assert.equal(calls.length, beforeProbe)
  const validProbe = await request('pending-signup-state', {}, correctionCookie)
  assert.deepEqual(validProbe.body, { resumable: true })
  assert.deepEqual(Object.keys(calls.at(-1).input), ['p_ticket'])
  resumableResult = false
  assert.deepEqual(
    (await request('pending-signup-state', {}, correctionCookie)).body,
    { resumable: false }
  )
  resumableResult = { user: 'must-not-leak' }
  assert.deepEqual(
    (await request('pending-signup-state', {}, correctionCookie)).body,
    { resumable: false }
  )
  const beforeOrigin = calls.length
  assert.equal(
    (
      await request(
        'pending-signup-state',
        {},
        { ...correctionCookie, origin: 'https://other.example' }
      )
    ).statusCode,
    403
  )
  assert.equal(calls.length, beforeOrigin)
  const canonicalUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  process.env.APP_ENV = 'production'
  process.env.NEXT_PUBLIC_SUPABASE_URL =
    'https://example.invalid'
  const beforeProductionGuard = calls.length
  assert.deepEqual(
    (await request('pending-signup-state', {}, correctionCookie)).body,
    { resumable: false }
  )
  assert.equal(
    calls.length,
    beforeProductionGuard,
    'Canonical probe must not contact a mismatched environment'
  )
  process.env.APP_ENV = 'uu'
  process.env.NEXT_PUBLIC_SUPABASE_URL = canonicalUrl
  assert.equal(
    (
      await request(
        'correct-signup-username',
        { ...input, userId: 'another-user', isVerified: false },
        correctionCookie
      )
    ).statusCode,
    200
  )
  assert.deepEqual(Object.keys(calls.at(-1).input).sort(), [
    'p_email',
    'p_ticket',
    'p_username',
  ])
  const beforePendingSend = calls.length
  assert.equal(
    (await request('resend-signup', input, correctionCookie)).statusCode,
    200
  )
  assert.deepEqual(
    calls.slice(beforePendingSend).map((c) => c.pathname),
    ['/rest/v1/rpc/marketplace_correct_pending_username', '/auth/v1/resend']
  )
  pendingProofFailure = true
  const beforeStaleSend = calls.length
  const staleResult = await request(
    'resend-signup',
    { ...input, resumeSignup: true, isVerified: false },
    correctionCookie
  )
  assert.equal(staleResult.statusCode, 403)
  assert.equal(
    calls.slice(beforeStaleSend).filter((c) => c.pathname === '/auth/v1/resend')
      .length,
    0
  )
  assert.equal(
    (await request('correct-signup-username', input, correctionCookie)).body
      .error,
    staleResult.body.error,
    'Same generic response for absent/stale/verified state'
  )
  const beforeStaleCreate = calls.length
  assert.equal(
    (await request('signup-code', input, correctionCookie)).statusCode,
    200
  )
  assert.equal(
    calls
      .slice(beforeStaleCreate)
      .filter((c) => c.pathname === '/auth/v1/signup').length,
    1
  )
  assert.equal(
    calls
      .slice(beforeStaleCreate)
      .filter(
        (c) =>
          c.pathname === '/auth/v1/resend' ||
          c.pathname.endsWith('marketplace_correct_pending_username')
      ).length,
    0,
    'Stale capability cannot redirect Create into pending/resend flow'
  )
  pendingProofFailure = false
  process.env.APP_ENV = 'production'
  assert.equal(
    (await request('correct-signup-username', input, correctionCookie))
      .statusCode,
    503
  )
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:54321'
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'public-test-key'
  process.env.SUPABASE_SECRET_KEY = ''
  const beforeVerification = calls.length
  passwordFailure = {
    status: 422,
    body: {
      code: 'same_password',
      msg: 'New password should be different from the old password.',
    },
  }
  const verified = await request('verify-signup', input)
  assert.equal(verified.statusCode, 200)
  assert.deepEqual(
    calls.slice(beforeVerification).map((c) => [c.pathname, c.method]),
    [
      ['/auth/v1/verify', 'POST'],
      ['/auth/v1/user', 'GET'],
      ['/rest/v1/rpc/marketplace_confirm_username', 'POST'],
    ],
    'Signup verifies OTP/user/profile, without password PUT or logout'
  )
  passwordFailure = null
  const beforeEdited = calls.length
  assert.equal(
    (
      await request('verify-signup', {
        ...input,
        password: 'Changed2！',
        updateSignupPassword: true,
      })
    ).statusCode,
    200
  )
  assert(
    calls
      .slice(beforeEdited)
      .some(
        (c) =>
          c.pathname.endsWith('/user') &&
          c.method === 'PUT' &&
          c.input.password === 'Changed2!'
      )
  )
  const verifyAt = calls
    .slice(beforeEdited)
    .findIndex((c) => c.pathname.endsWith('/verify'))
  const updateAt = calls
    .slice(beforeEdited)
    .findIndex((c) => c.pathname.endsWith('/user') && c.method === 'PUT')
  assert(
    updateAt > verifyAt,
    'Edited password is saved only after verification'
  )
  passwordFailure = {
    status: 422,
    body: { code: 'same_password', msg: 'Unchanged password' },
  }
  assert.equal(
    (await request('verify-signup', { ...input, updateSignupPassword: true }))
      .statusCode,
    200
  )
  passwordFailure = {
    status: 422,
    body: { code: 'weak_password', msg: 'Rejected by provider' },
  }
  assert.equal(
    (await request('verify-signup', { ...input, updateSignupPassword: true }))
      .statusCode,
    400
  )
  assert(
    calls.at(-1).pathname.endsWith('/logout'),
    'Edited-password failure closes the session'
  )
  passwordFailure = null
  failure = { status: 400, body: { code: 'otp_expired', msg: 'Expired' } }
  const beforeOld = calls.length
  assert.equal(
    (await request('verify-signup', { ...input, updateSignupPassword: true }))
      .statusCode,
    400
  )
  assert(
    !calls.slice(beforeOld).some((c) => c.method === 'PUT'),
    'Rejected old code cannot update credentials'
  )
  failure = null
  usernameFailure = true
  const beforeWrongName = calls.length
  assert.equal(
    (
      await request('verify-signup', {
        ...input,
        username: 'Different_member',
        updateSignupPassword: true,
      })
    ).statusCode,
    503
  )
  assert(
    !calls.slice(beforeWrongName).some((c) => c.method === 'PUT'),
    'Username mismatch cannot update the account password'
  )
  assert(calls.at(-1).pathname.endsWith('/logout'))
  usernameFailure = false
  assert(
    calls.some(
      (c) => c.pathname.endsWith('/verify') && c.input.type === 'email'
    )
  )
  assert(verified.headers.get('Set-Cookie').some((h) => /HttpOnly/i.test(h)))
  const restored = await request(
    'session',
    {},
    {
      cookie: verified.headers
        .get('Set-Cookie')
        .map((h) => h.split(';')[0])
        .join('; '),
    }
  )
  assert.equal(restored.statusCode, 200)
  assert.deepEqual(
    restored.body.seller,
    { id: user.id, displayName: input.username },
    'OTP response cookies authenticate the existing success-session refresh'
  )
  assert.equal((await request('sign-in', input)).statusCode, 200)
  for (const [stored, entered] of [['Password1！', 'Password1!'], ['Password1!', 'Password1！']]) {
    storedLoginPassword = stored
    const start = calls.length
    assert.equal((await request('sign-in', { ...input, password: entered })).statusCode, 200)
    assert.deepEqual(calls.slice(start).filter(c => c.pathname.endsWith('/token')).map(c => c.input.password), [entered, stored])
  }
  storedLoginPassword = null
  for (const [status, code, count] of [[400, 'invalid_credentials', 2], [429, 'over_request_rate_limit', 1], [400, 'email_not_confirmed', 1]]) {
    failure = { status, body: { code, msg: 'Mock provider failure' } }
    const before = calls.length
    const result = await request('sign-in', input)
    assert.equal(result.statusCode, status === 429 ? 429 : 400)
    assert.equal(calls.slice(before).filter(c => c.pathname.endsWith('/token')).length, count)
  }
  failure = null
  const startCanonical = calls.length
  assert.equal((await request('signup-code', {...input, password: 'Password1！'})).statusCode, 200)
  assert.equal(calls.slice(startCanonical).find(c => c.pathname.endsWith('/signup')).input.password, 'Password1!')
  const beforeLegacy = calls.length
  assert.equal((await request('email', { email: user.email })).statusCode, 200)
  assert.equal(
    (await request('verify', { email: user.email, code: input.code }))
      .statusCode,
    200
  )
  assert.equal(
    (await request('email', { email: 'unknown@uwo.ca' })).statusCode,
    400
  )
  const legacyCalls = calls.slice(beforeLegacy)
  assert.equal(legacyCalls.filter((c) => c.pathname.endsWith('/otp')).length, 2)
  assert(
    !legacyCalls.some((c) => c.pathname.endsWith('/signup')),
    'Legacy login cannot reach registration'
  )
  assert(
    legacyCalls.some(
      (c) => c.pathname.endsWith('/verify') && c.input.type === 'email'
    )
  )
  assert.equal((await request('recover', input)).statusCode, 200)
  const beforeRecovery = calls.length
  assert.equal((await request('reset-password', {...input, password: 'Password1！'})).statusCode, 200)
  assert(
    calls
      .slice(beforeRecovery)
      .some(
        (c) =>
          c.pathname.endsWith('/user') &&
          c.method === 'PUT' &&
          c.input.password === input.password
      ),
    'Recovery still writes the new password'
  )
  passwordFailure = {
    status: 422,
    body: {
      code: 'same_password',
      msg: 'New password should be different from the old password.',
    },
  }
  assert.match(
    (await request('reset-password', input)).body.error,
    /Unable to save this password/
  )
  assert(
    calls.at(-1).pathname.endsWith('/logout'),
    'Recovery failure still signs out'
  )
  passwordFailure = null
  assert(
    calls.some(
      (c) => c.pathname.endsWith('/verify') && c.input.type === 'recovery'
    )
  )
  assert.equal(
    (await request('verify-signup', { ...input, code: '' })).statusCode,
    400
  )
  failure = {
    status: 400,
    body: { code: 'otp_expired', msg: 'sensitive internals' },
  }
  const expired = await request('verify-signup', input)
  assert.match(expired.body.error, /incorrect or expired/)
  assert(!expired.body.error.includes('sensitive'))
  failure = {
    status: 400,
    body: { code: 'invalid_credentials', msg: 'sensitive internals' },
  }
  assert.match(
    (await request('sign-in', input)).body.error,
    /Check your email and password/
  )
  failure = {
    status: 422,
    body: { code: 'weak_password', msg: 'Provider password policy details' },
  }
  const weakPassword = await request('signup-code', {
    ...input,
    password: '11111111A!',
  })
  assert.equal(weakPassword.statusCode, 400)
  assert.equal(
    weakPassword.body.error,
    'Password does not meet the required security rules.'
  )
  failure = {
    status: 429,
    body: { code: 'over_email_send_rate_limit', msg: 'sensitive' },
  }
  assert.equal((await request('signup-code', input)).statusCode, 429)
  failure = {
    status: 500,
    body: {
      code: 'unexpected_failure',
      msg: `Database error saving new user ${input.email} ${input.password} ${input.code} ${token}`,
    },
  }
  const diagnostics = []
  const previousError = console.error
  let signupFailed
  console.error = (...args) => diagnostics.push(args)
  try {
    signupFailed = await request('signup-code', input)
  } finally {
    console.error = previousError
  }
  assert.equal(signupFailed.statusCode, 400)
  const diagnostic = diagnostics.find(
    (d) => d[0] === 'Marketplace signup provider failure'
  )[1]
  assert.equal(diagnostic.providerStatus, 500)
  assert.equal(diagnostic.providerCode, 'unexpected_failure')
  assert.match(diagnostic.providerMessage, /Database error saving new user/)
  assert.equal(diagnostic.request.options.data.username, input.username)
  assert.deepEqual(diagnostic.passwordFacts, {
    length: input.password.length,
    hasUppercase: true,
    hasNumber: true,
    hasSymbol: true,
    hasLowercase: true,
  })
  for (const secret of [input.email, input.password, input.code, token])
    assert(
      !JSON.stringify(diagnostic).includes(secret),
      'Provider diagnostic redacts secrets'
    )
  assert(
    !signupFailed.body.error.includes('Database error'),
    'Raw provider details stay server-only'
  )
  failure = null
  assert.equal(
    (await request('sign-in', input, { origin: 'https://other.example' }))
      .statusCode,
    403
  )
  console.log(
    'Auth modal API: password policy, Western/consent checks, signup metadata, existing-user-only legacy OTP, OTP session/profile without a second password write, unchanged recovery, cookies, redacted provider diagnostics and origin checks passed (mocked transport).'
  )
}
main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
