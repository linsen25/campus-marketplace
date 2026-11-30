const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')

const source = (file) =>
  ts.createSourceFile(
    file,
    fs.readFileSync(file, 'utf8'),
    ts.ScriptTarget.ES2020,
    true,
    ts.ScriptKind.TSX
  )

const walk = (node, visitor) => {
  visitor(node)
  ts.forEachChild(node, (child) => walk(child, visitor))
}

const nameOf = (node) => node.getText()
const propNames = (node) =>
  node.attributes.properties.map((property) =>
    ts.isJsxAttribute(property) || ts.isJsxSpreadAttribute(property)
      ? nameOf(property.name)
      : ''
  )

const currentStep = source('components/home/order-current-step.tsx')
const campusPayment = source('components/home/order-campus-payment.tsx')
const paymentEntries = []
const legacyDeliveryPayments = []
const oldDomainPaymentActions = []

walk(currentStep, (node) => {
  if (
    ts.isJsxSelfClosingElement(node) &&
    nameOf(node.tagName) === 'OrderCampusPayment'
  )
    paymentEntries.push(node)
  if (ts.isIdentifier(node) && node.text === 'BuyerDeliveryPayment')
    legacyDeliveryPayments.push(node)
  if (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === 'act' &&
    ts.isStringLiteral(node.arguments[0]) &&
    node.arguments[0].text === 'payment'
  )
    oldDomainPaymentActions.push(node)
})

assert.equal(
  paymentEntries.length,
  2,
  'payment-stage and Delivery-checkout entries must both render OrderCampusPayment'
)
for (const entry of paymentEntries) {
  const props = propNames(entry)
  for (const prop of ['order', 'role', 'showDetails', 'onRefresh', 'onUpdated'])
    assert(props.includes(prop), `OrderCampusPayment is missing ${prop}`)
  assert(
    !props.includes('onPay'),
    'Delivery payment must not receive old onPay'
  )
}
assert.equal(
  legacyDeliveryPayments.length,
  0,
  'obsolete BuyerDeliveryPayment must not remain in the Checkout component'
)
assert.equal(
  oldDomainPaymentActions.length,
  0,
  'Delivery Checkout must not call the legacy Order Domain payment action'
)
assert(
  paymentEntries.some((entry) => propNames(entry).includes('disabled')),
  'Delivery Checkout must pass its active blocked state to the payment control'
)

let startsPaymentIntent = false
let wiresStripePrepare = false
walk(campusPayment, (node) => {
  if (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === 'mutateCampusOrder' &&
    ts.isStringLiteral(node.arguments[1]) &&
    node.arguments[1].text === 'payment'
  )
    startsPaymentIntent = true
  if (
    ts.isJsxSelfClosingElement(node) &&
    nameOf(node.tagName) === 'StripeOrderPayment'
  ) {
    const prepare = node.attributes.properties.find(
      (property) =>
        ts.isJsxAttribute(property) && nameOf(property.name) === 'prepare'
    )
    if (
      prepare &&
      ts.isJsxAttribute(prepare) &&
      prepare.initializer &&
      ts.isJsxExpression(prepare.initializer) &&
      prepare.initializer.expression &&
      ts.isIdentifier(prepare.initializer.expression) &&
      prepare.initializer.expression.text === 'preparePayment'
    )
      wiresStripePrepare = true
  }
})

assert(
  startsPaymentIntent,
  'OrderCampusPayment must start payment through mutateCampusOrder'
)
assert(
  wiresStripePrepare,
  'StripeOrderPayment must receive the PaymentIntent prepare callback'
)
console.log(
  'PASS Delivery Checkout renders the shared PaymentIntent component, cannot dispatch legacy act(payment), and preserves the Stripe prepare contract'
)
