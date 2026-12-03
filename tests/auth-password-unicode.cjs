const assert = require('node:assert/strict')
const {
  passwordRules,
  validSignupPassword,
  canonicalPassword,
  passwordsMatch,
  verifyPasswordWidth,
} = require('../lib/auth-password.ts')

const symbolRule = passwordRules.find((rule) => rule.label === '1 symbol')
assert.ok(symbolRule, 'Symbol rule must exist')

for (const symbol of ['!', '！', '?', '？', '@', '。']) {
  assert.equal(symbolRule.test(symbol), true)
  assert.equal(validSignupPassword(`Test1234${symbol}`), true)
}

for (const value of [' ', '中', 'A', '8']) {
  assert.equal(symbolRule.test(value), false)
}

assert.equal(validSignupPassword('Test1234'), false)
assert.equal(validSignupPassword('Test1234！'), true)
for (const value of [' Test1234！', 'Test1234！ ', 'Test 1234！', 'Test\t1234！', 'Test\u30001234！']) {
  assert.equal(validSignupPassword(value), false)
}

assert.notEqual('Test1234!', 'Test1234！')
assert.notEqual('Test1234?', 'Test1234？')

assert.equal(canonicalPassword('Test1234！'), 'Test1234!')
assert.equal(canonicalPassword('！!？?。Ａ '), '!!？?。Ａ ')
assert.equal(passwordsMatch('Test1234！', 'Test1234!'), true)
assert.equal(passwordsMatch('Test1234？', 'Test1234?'), false)
async function checkWidths() {
  const invalid = { status: 400, code: 'invalid_credentials' }
  for (const [input, stored, attempts] of [
    ['Test1234!', 'Test1234！', 2],
    ['Test1234！', 'Test1234!', 2],
    ['Test1234！', 'Test1234！', 1],
    ['Test1234!', 'Test1234!', 1],
    ['Test1234！？', 'Test1234!?', 2],
    ['Test1234?', 'Test1234？', 1],
    ['Wrong1!', 'Test1234！', 2],
  ]) {
    const calls = []
    const { result, verifiedPassword } = await verifyPasswordWidth(input, async (value) => {
      calls.push(value)
      return { error: value === stored ? null : invalid }
    })
    assert.equal(calls.length, attempts)
    assert.equal(calls[0], input)
    assert.equal(result.error === null, calls.includes(stored))
    if (!result.error) assert.equal(verifiedPassword, stored)
  }
  for (const error of [
    {status: 429, code: 'invalid_credentials'},
    {status: 400, code: 'email_not_confirmed'},
    {status: 503, code: 'unexpected_failure'},
    {status: 400},
  ]) {
    let calls = 0
    const result = await verifyPasswordWidth('Test1234!', async () => { calls++; return {error} })
    assert.equal(calls, 1)
    assert.equal(result.result.error, error)
  }
  let calls = 0
  await assert.rejects(verifyPasswordWidth('Test1234!', async () => { calls++; throw Error('transport') }))
  assert.equal(calls, 1)
  console.log('PASS: Unicode policy, bang-only compatibility, exact-first, bounded retry, provider failure isolation')
}
checkWidths().catch((error) => { console.error(error); process.exitCode = 1 })