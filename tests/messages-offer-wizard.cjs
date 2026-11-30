const assert = require('node:assert/strict')
const fs = require('node:fs')

const editor = fs.readFileSync('components/home/offer-editor.tsx', 'utf8')
const chat = fs.readFileSync('components/home/messages-chat.tsx', 'utf8')
const attachments = fs.readFileSync(
  'components/home/message-attachments.tsx',
  'utf8'
)

assert.match(editor, /MultiStepForm/)
for (const title of [
  'Offer price',
  'Fulfillment',
  'Payment Method',
  'Review Offer',
])
  assert.match(editor, new RegExp(title))
assert.match(editor, /await onSend\(reviewTerms\)/)
assert.match(editor, /validateNewOrderSchedule/)
assert.match(editor, /meetingReference/)
assert.match(editor, /paymentMode,/)
assert.match(editor, /terms\.paymentMethod === 'interac_etransfer'/)
assert.match(editor, /terms\.paymentMethod === 'in_person'/)
assert.match(
  editor,
  /const original = reference\?\.terms \?\? initial\?\.terms/
)
assert.match(
  editor,
  /offerExternalMethod\(original, listing\.live\?\.preferredPaymentMode\)/
)
assert.match(editor, /original\.meetingLocationDetail/)
assert.match(chat, /const initial = requestedOffer \?\? activeOffer/)
assert.match(editor, /maxLength=\{3\}/)
assert.match(editor, /timePickerVariant="offer"/)
assert.match(editor, /lock\.current/)
assert.match(chat, /SmoothDropdownAnimatedItem/)
assert.match(chat, /useReducedMotion/)
assert.match(chat, /aria-expanded=\{addMenu\}/)
assert.match(attachments, /ShiningButton/)
assert.match(attachments, /loading=\{sending\}/)

console.log(
  'PASS Messages Offer wizard static: authoritative Offer-term inheritance, shared dropdown motion, and loading attachment actions.'
)
