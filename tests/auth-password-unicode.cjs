const assert = require('node:assert/strict')
const {
  passwordRules,
  validSignupPassword,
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

assert.notEqual('Test1234!', 'Test1234！')
assert.notEqual('Test1234?', 'Test1234？')

console.log('PASS: Unicode password validation')