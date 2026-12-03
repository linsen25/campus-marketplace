// Isolated render contract: no browser, network, credentials, or database.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const path = require('node:path')
const root = process.argv[2] || process.cwd()
const source = (p) => fs.readFileSync(path.join(root, p), 'utf8')
const jsx = (type, props) => ({ type, props: props || {} })
const tag = (name) => Object.assign(() => null, { displayName: name })
const mocks = new Map()
const account = { username: 'FixtureMember', email: 'fixture@example.test', emailVerified: true, createdAt: '2026-10-01T00:00:00Z', nextUsernameChangeAt: null }
let initialAccount = false
let forcedDialog = null
let hookIndex = 0
function load(file) {
  const m = { exports: {} }
  const result = ts.transpileModule(source(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020, esModuleInterop: true }, reportDiagnostics: true, fileName: file })
  assert.equal(result.diagnostics.filter(x => x.category === ts.DiagnosticCategory.Error).length, 0, file)
  const css = new Proxy({}, { get: (_, p) => String(p) })
  const req = (name) => {
    if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' }
    if (name === 'react') return { useState: (initial) => { const index = hookIndex++; const value = initialAccount ? account : (index === 2 && forcedDialog ? forcedDialog : initial); initialAccount = false; return [value, () => {}] }, useEffect: () => {}, useRef: (v) => ({ current: v }) }
    if (name.endsWith('.css')) return { __esModule: true, default: css }
    if (name === '@/lib/marketplace-auth') return { isWesternEmail: () => false }
    if (name === '@/lib/auth-username') return { validUsername: () => true, reservedUsername: () => false }
    if (name === '@/lib/auth-password') return { validSignupPassword: () => true, passwordRules: [] }
    if (name === '@/components/ui/content-reveal') return { useContentReveal: () => '' }
    if (name === '@/lib/profile-avatar') return { profileAvatarRules: { mimeTypes: ['image/png'], maxBytes: 3145728 } }
    if (name === '@/lib/listings-api') return { marketplaceRequest: () => { throw Error('Unexpected network') } }
    if (!mocks.has(name)) mocks.set(name, new Proxy({ __esModule: true }, { get: (obj, k) => k in obj ? obj[k] : (obj[k] = tag(k === 'default' ? name : k)) }))
    return mocks.get(name)
  }
  new Function('require', 'module', 'exports', result.outputText)(req, m, m.exports)
  return m.exports
}
function walk(node, predicate) {
  if (node == null || typeof node === 'boolean') return []
  if (Array.isArray(node)) return node.flatMap(x => walk(x, predicate))
  if (typeof node !== 'object') return predicate(node) ? [node] : []
  return [...(predicate(node) ? [node] : []), ...walk(node.props?.children, predicate)]
}
const component = (tree, name) => walk(tree, x => x.type?.displayName === name)
const txt = (tree, name) => walk(tree, x => typeof x === 'string' && x === name)
const attr = (tree, key, val) => walk(tree, x => x.props?.[key] === val)
const { ProfileOverview } = load('components/home/profile-overview.tsx')
const render = (props) => { hookIndex = 0; initialAccount = true; return ProfileOverview({ onAvatarSave: () => {}, ...props }) }
const system = render({ settings: true, sessionAction: jsx('button', { children: 'Log out' }) })
assert.equal(attr(system, 'data-account-surface', 'system').length, 1)
assert.equal(attr(system, 'data-profile-avatar-row', 'true').length, 0)
assert.equal(txt(system, 'Username').length, 0)
assert.equal(txt(system, 'Change password').length, 1)
assert.equal(txt(system, 'Account email').length, 1)
assert.equal(txt(system, 'Member since').length, 1)
assert.equal(txt(system, 'Log out').length, 1)
assert.equal(component(system, 'FinancialSettings').length, 1)
assert.equal(component(system, 'FinancialSettings')[0].props.settings, true)
assert.equal(component(system, 'NotificationSettings').length, 1)
const columns = attr(system, 'className', 'systemColumn')
assert.equal(columns.length, 2)
assert.equal(component(columns[0], 'NotificationSettings').length, 1)
assert.equal(component(columns[1], 'FinancialSettings').length, 1)
const resale = render({ resaleSettings: true })
assert.equal(attr(resale, 'data-account-surface', 'resale').length, 1)
assert.equal(attr(resale, 'data-profile-avatar-row', 'true').length, 1)
assert.equal(txt(resale, 'Edit Avatar').length, 1)
assert.equal(txt(resale, 'Change username').length, 1)
assert.equal(txt(resale, 'Change password').length, 0)
assert.equal(component(resale, 'FinancialSettings').length, 0)
assert.equal(component(resale, 'NotificationSettings').length, 0)
assert.equal(component(resale, 'ResalePreferences').length, 1)
assert.equal(component(resale, 'ResalePublicIdentity').length, 1)
assert.equal(component(system, 'ResalePublicIdentity').length, 0)
assert.equal(txt(resale, 'About Resale').length, 1)
assert.equal(txt(resale, 'Secure exchange verification').length, 1)
const overview = render({})
assert.equal(attr(overview, 'data-profile-avatar-row', 'true').length, 0)
assert.equal(txt(overview, 'Avatar').length, 0)
assert.equal(txt(overview, 'Username').length, 0)
assert.equal(component(overview, 'ProfileAvatar').length, 0)
assert.equal(txt(overview, 'Change username').length, 0)
assert.equal(component(overview, 'FinancialSettings')[0].props.settings, false)
const identity = attr(overview, 'className', 'profileIdentityGrid')
const finance = attr(overview, 'className', 'profileFinance')
assert.equal(identity.length, 1)
assert.equal(finance.length, 1)
assert.equal(txt(identity[0], 'Account email').length, 1)
assert.equal(txt(identity[0], 'Username').length, 0)
assert.equal(txt(identity[0], 'Email verification').length, 1)
assert.equal(txt(identity[0], 'Verified').length, 1)
assert.equal(txt(identity[0], 'Member since').length, 1)
assert.equal(component(identity[0], 'FinancialSettings').length, 0)
assert.equal(component(finance[0], 'FinancialSettings').length, 1)
assert.equal(attr(resale, 'className', 'profileFinance').length, 0)
const css = source('components/home/profile.module.css')
assert(css.includes('.profileSummaryAccount { grid-template-columns: repeat(2, minmax(0, 1fr));'))
assert(css.includes('--resale-profile-avatar-size: 112px'))
assert(css.includes('--resale-profile-avatar-size: 80px'))
assert(source('components/home/profile-overview.tsx').includes("width: 'var(--resale-profile-avatar-size)'"))
assert(css.includes('.profileChannelIdentity .profileAvatar, .profileShopLogo { width: 72px; height: 72px; flex: 0 0 72px; }'))
assert(css.includes('.profileFinance section[data-financial-capability] { grid-template-columns: 64px minmax(0, 1fr);'))
assert.equal(txt(resale, 'Username').length, 1)
assert.equal(component(resale, 'ProfileAvatar').length, 1)
forcedDialog = 'username'
const usernameTree = render({ resaleSettings: true })
forcedDialog = null
const change = walk(usernameTree, x => x.type?.name === 'ChangeDialog')
assert.equal(change.length, 1)
hookIndex = 0
const usernameDialog = change[0].type(change[0].props)
assert.equal(txt(usernameDialog, 'Change Username').length, 1)
assert.equal(txt(usernameDialog, 'Current username').length, 1)
assert.equal(txt(usernameDialog, 'Save Username').length, 1)
assert.equal(txt(usernameDialog, 'Cancel').length, 0)
assert.equal(component(usernameDialog, 'DialogCloseButton').length, 1)
const saveUsername = walk(usernameDialog, x => x.props?.children === 'Save Username')
assert.equal(saveUsername[0].props.disabled, true)
const { AvatarDialog } = load('components/home/profile-avatar.tsx')
const avatar = AvatarDialog({ username: 'FixtureMember', onClose: () => {}, onSave: () => {} })
assert.equal(txt(avatar, 'Edit Avatar').length, 1)
assert.equal(txt(avatar, 'Save Avatar').length, 1)
assert.equal(txt(avatar, 'Cancel').length, 0)
assert.equal(component(avatar, 'FileDrop')[0].props.multiple, false)
assert.equal(component(avatar, 'DialogCloseButton').length, 1)
const sidebar = source('components/home/animated-sidebar-demo.tsx')
assert.equal((sidebar.match(/resaleSettings=\{true\}/g) || []).length, 2)
assert.equal((sidebar.match(/'shop-reviews', 'resale-settings'\]\.includes\(/g) || []).length, 2)
assert.equal((sidebar.match(/<AccountAnalysis/g) || []).length, 2)
console.log('PASS Settings surface split: system only, resale identity and preferences, read-only Profile, two navigation paths, avatar and username editor contract; no network/browser')
