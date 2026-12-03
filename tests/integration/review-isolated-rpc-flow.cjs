/* Local-only, direct Supabase integration probe. Never targets cloud or writes an order state. */
const assert = require('node:assert/strict')
const { randomUUID, createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const base = process.env.UU_ISOLATED_API || 'http://127.0.0.1:57321'
assert.equal(base, 'http://127.0.0.1:57321', 'Refusing a non-isolated target.')
function localKey(pattern, label) {
  const yml = execFileSync('docker', ['exec', 'supabase_kong_remotealigned_20261130', 'cat', '/home/kong/kong.yml'], { encoding: 'utf8', windowsHide: true })
  const key = yml.match(pattern)?.[1]
  assert.ok(key, `Local ${label} key unavailable.`)
  return key
}
const serviceKey = () => localKey(/headers\.apikey == '(sb_secret_[^']+)'/, 'service role')
const anonKey = () => localKey(/headers\.apikey == '(sb_publishable_[^']+)'/, 'publishable')
async function call(path, options = {}) {
  const response = await fetch(base + path, { method: options.method || 'GET', headers: { apikey: options.key, ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}), ...(options.body ? { 'Content-Type': 'application/json' } : {}), Prefer: 'return=representation' }, ...(options.body ? { body: JSON.stringify(options.body) } : {}) })
  const text = await response.text(); let json = null
  try { json = text ? JSON.parse(text) : null } catch {}
  return { status: response.status, text, json }
}
async function upload(path, key, token, bytes, contentType) {
  const response = await fetch(base + path, {
    method: 'POST',
    headers: { apikey: key, Authorization: `Bearer ${token}`, 'Content-Type': contentType, 'x-upsert': 'false' },
    body: bytes,
  })
  const text = await response.text(); let json = null
  try { json = text ? JSON.parse(text) : null } catch {}
  return { status: response.status, text, json }
}
async function download(path, key) {
  const response = await fetch(base + path, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  })
  return {
    status: response.status,
    body: Buffer.from(await response.arrayBuffer()),
    contentType: response.headers.get('content-type') || '',
  }
}
const rpcPath = (name) => `/rest/v1/rpc/${name}`
function nextQuarter() {
  const date = new Date(Date.now() + 2 * 60 * 60 * 1000)
  date.setUTCMinutes(Math.ceil(date.getUTCMinutes() / 15) * 15, 0, 0)
  return date.toISOString()
}
async function user(service, anon, label) {
  const password = `Local-review-${randomUUID()}!`, email = `${label}-${randomUUID().slice(0, 12)}@isolated.invalid`
  const username = `${label.replace(/[^a-z0-9_]/gi, '').slice(0, 8)}_${randomUUID().replaceAll('-', '').slice(0, 8)}`
  const made = await call('/auth/v1/admin/users', { key: service, method: 'POST', body: { email, password, email_confirm: true, user_metadata: { username } } })
  assert.equal(made.status, 200, `Auth Admin ${label}: ${made.text}`)
  const session = await call('/auth/v1/token?grant_type=password', { key: anon, method: 'POST', body: { email, password } })
  assert.equal(session.status, 200, `Auth sign-in ${label}: ${session.text}`)
  return { id: made.json.id, token: session.json.access_token }
}
async function completedResaleOrder({ seller, buyer, anon, service, meeting, suffix }) {
  const created = await call('/rest/v1/listings', { key: anon, token: seller.token, method: 'POST', body: {
    title: `Isolated Review Photo ${suffix}`, description: 'Local isolated photo-flow fixture.', price_cents: 1300, currency: 'CAD', category: 'Electronics', subcategory: 'Cameras', condition: 'good', pickup_area: 'On campus', expected_image_count: 1,
    preferred_payment_mode: 'external', ...meeting,
  } })
  assert.equal(created.status, 201, `Photo-flow listing insert: ${created.text}`)
  const listingId = created.json?.[0]?.id
  const image = await call('/rest/v1/listing_images', { key: anon, token: seller.token, method: 'POST', body: { listing_id: listingId, slot: 1 } })
  assert.equal(image.status, 201, `Photo-flow image reservation: ${image.text}`)
  const row = image.json?.[0], pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADElEQVR42mNk+M/wHwAF/gL+8eAG9wAAAABJRU5ErkJggg==', 'base64')
  assert.ok(row?.path && row?.storage_bucket, 'Photo-flow image reservation incomplete.')
  const stored = await upload(`/storage/v1/object/${encodeURIComponent(row.storage_bucket)}/${row.path.split('/').map(encodeURIComponent).join('/')}`, anon, seller.token, pixel, 'image/png')
  assert.ok(stored.status >= 200 && stored.status < 300, `Photo-flow image upload: ${stored.text}`)
  const attached = await call(`/rest/v1/listing_images?id=eq.${encodeURIComponent(row.id)}`, { key: anon, token: seller.token, method: 'PATCH', body: { ready: true } })
  assert.equal(attached.status, 200, `Photo-flow attach: ${attached.text}`)
  const finalized = await call(rpcPath('marketplace_finalize_listing'), { key: anon, token: seller.token, method: 'POST', body: { listing_id: listingId } })
  assert.equal(finalized.status, 200, `Photo-flow finalize: ${finalized.text}`)
  const conversation = await call(rpcPath('marketplace_find_or_create_conversation'), { key: anon, token: buyer.token, method: 'POST', body: { p_listing_id: listingId } })
  assert.equal(conversation.status, 200, `Photo-flow conversation: ${conversation.text}`)
  const terms = { item_amount_cents: 1300, fulfillment: 'on_campus', payment_mode: 'external', payment_mode_version: 1, meetup_location: meeting.meeting_location, meetup_location_provider: meeting.meeting_location_provider, meetup_place_id: meeting.meeting_place_id, scheduled_at: nextQuarter(), note: 'Local isolated photo-flow test.' }
  const offer = await call(rpcPath('marketplace_submit_offer'), { key: anon, token: buyer.token, method: 'POST', body: { p_conversation_id: conversation.json?.id, p_terms: terms, p_client_action_id: randomUUID(), p_comparison_offer_id: null, p_kind: 'create' } })
  assert.equal(offer.status, 200, `Photo-flow offer: ${offer.text}`)
  const offerId = offer.json?.id, command = randomUUID()
  const preflight = await call(rpcPath('marketplace_offer_accept_preflight'), { key: anon, token: seller.token, method: 'POST', body: { p_offer_id: offerId, p_client_action_id: command } })
  assert.equal(preflight.status, 200, `Photo-flow preflight: ${preflight.text}`)
  const batch = await call(rpcPath('marketplace_prepare_order_media'), { key: service, method: 'POST', body: { p_offer: offerId, p_actor: seller.id, p_command: command } })
  assert.equal(batch.status, 200, `Photo-flow media prepare: ${batch.text}`)
  for (const asset of batch.json?.assets || []) {
    const source = await download(`/storage/v1/object/${encodeURIComponent(asset.source_bucket)}/${asset.source_path.split('/').map(encodeURIComponent).join('/')}`, service)
    assert.equal(source.status, 200, 'Photo-flow source read failed.')
    const target = `/storage/v1/object/order-snapshot-media/${asset.path.split('/').map(encodeURIComponent).join('/')}`
    const copied = await upload(target, service, service, source.body, source.contentType)
    assert.ok([200, 201, 409].includes(copied.status), `Photo-flow snapshot copy: ${copied.text}`)
    const verified = await call(rpcPath('marketplace_verify_order_media'), { key: service, method: 'POST', body: { p_asset: asset.id, p_mime: source.contentType, p_size: source.body.length, p_sha: createHash('sha256').update(source.body).digest('hex') } })
    assert.equal(verified.status, 200, `Photo-flow media verify: ${verified.text}`)
  }
  const accepted = await call(rpcPath('marketplace_accept_offer'), { key: anon, token: seller.token, method: 'POST', body: { p_offer_id: offerId, p_client_action_id: command, p_media_batch: batch.json?.id } })
  assert.equal(accepted.status, 200, `Photo-flow accept: ${accepted.text}`)
  const orderId = accepted.json?.id
  for (const session of [buyer, seller]) {
    const agreement = await call(rpcPath('marketplace_confirm_order_agreement'), { key: anon, token: session.token, method: 'POST', body: { p_order_id: orderId } })
    assert.equal(agreement.status, 200, `Photo-flow agreement: ${agreement.text}`)
  }
  const credential = await call(rpcPath('marketplace_handoff_credential'), { key: anon, token: buyer.token, method: 'POST', body: { p_order_id: orderId } })
  assert.equal(credential.status, 200, `Photo-flow credential: ${credential.text}`)
  const handoff = await call(rpcPath('marketplace_verify_handoff'), { key: anon, token: seller.token, method: 'POST', body: { p_order_id: orderId, p_channel: 'code', p_credential: credential.json?.code, p_client_action_id: randomUUID() } })
  assert.equal(handoff.status, 200, `Photo-flow handoff: ${handoff.text}`)
  assert.equal(handoff.json?.verified, true, 'Photo-flow handoff failed.')
  return { orderId, listingId }
}
async function main() {
  const service = serviceKey(), anon = anonKey()
  assert.equal((await call('/auth/v1/health', { key: anon })).status, 200)
  const seller = await user(service, anon, 'review-seller'), buyer = await user(service, anon, 'review-buyer')
  // Verified in the normal UU Google Places flow before this isolated test.
  // Google is not called by this client.
  const verifiedMeeting = {
    preferred_fulfillment: 'ON_CAMPUS', meeting_area: 'ON_CAMPUS',
    meeting_location: 'The D.B. Weldon Library', meeting_location_provider: 'google',
    meeting_place_id: 'ChIJ5Y4DOj3uLogRitwE09LNyXo',
  }
  const listing = await call('/rest/v1/listings', { key: anon, token: seller.token, method: 'POST', body: {
    title: 'Isolated Review Flow Listing', description: 'Local isolated integration fixture only.', price_cents: 1200, currency: 'CAD', category: 'Electronics', subcategory: 'Cameras', condition: 'good', pickup_area: 'On campus', expected_image_count: 1,
    preferred_payment_mode: 'external', ...verifiedMeeting,
  } })
  assert.equal(listing.status, 201, `Resale listing insert: ${listing.text}`)
  const listingId = listing.json?.[0]?.id
  assert.ok(listingId, 'Listing insertion returned no identity.')
  const image = await call('/rest/v1/listing_images', { key: anon, token: seller.token, method: 'POST', body: { listing_id: listingId, slot: 1 } })
  assert.equal(image.status, 201, `Listing image reservation: ${image.text}`)
  const imageRow = image.json?.[0]
  assert.ok(imageRow?.id && imageRow?.path && imageRow?.storage_bucket, 'Listing image reservation incomplete.')
  const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADElEQVR42mNk+M/wHwAF/gL+8eAG9wAAAABJRU5ErkJggg==', 'base64')
  const stored = await upload(`/storage/v1/object/${encodeURIComponent(imageRow.storage_bucket)}/${imageRow.path.split('/').map(encodeURIComponent).join('/')}`, anon, seller.token, pixel, 'image/png')
  assert.ok(stored.status >= 200 && stored.status < 300, `Listing image upload: ${stored.text}`)
  const attached = await call(`/rest/v1/listing_images?id=eq.${encodeURIComponent(imageRow.id)}`, { key: anon, token: seller.token, method: 'PATCH', body: { ready: true } })
  assert.equal(attached.status, 200, `Listing image attach: ${attached.text}`)
  const published = await call('/rest/v1/rpc/marketplace_finalize_listing', { key: anon, token: seller.token, method: 'POST', body: { listing_id: listingId } })
  assert.equal(published.status, 200, `Listing finalize: ${published.text}`)
  const conversation = await call(rpcPath('marketplace_find_or_create_conversation'), { key: anon, token: buyer.token, method: 'POST', body: { p_listing_id: listingId } })
  assert.equal(conversation.status, 200, `Conversation: ${conversation.text}`)
  const conversationId = conversation.json?.id
  assert.ok(conversationId, 'Conversation creation returned no identity.')
  const terms = {
    item_amount_cents: 1200, fulfillment: 'on_campus', payment_mode: 'external', payment_mode_version: 1,
    meetup_location: verifiedMeeting.meeting_location, meetup_location_provider: verifiedMeeting.meeting_location_provider,
    meetup_place_id: verifiedMeeting.meeting_place_id, scheduled_at: nextQuarter(), note: 'Local isolated External Cash Meeting integration test.',
  }
  const offer = await call(rpcPath('marketplace_submit_offer'), { key: anon, token: buyer.token, method: 'POST', body: {
    p_conversation_id: conversationId, p_terms: terms, p_client_action_id: randomUUID(), p_comparison_offer_id: null, p_kind: 'create',
  } })
  assert.equal(offer.status, 200, `Offer: ${offer.text}`)
  const offerId = offer.json?.id
  assert.ok(offerId, 'Offer returned no identity.')
  const acceptCommand = randomUUID()
  const preflight = await call(rpcPath('marketplace_offer_accept_preflight'), { key: anon, token: seller.token, method: 'POST', body: { p_offer_id: offerId, p_client_action_id: acceptCommand } })
  assert.equal(preflight.status, 200, `Offer accept preflight: ${preflight.text}`)
  assert.equal(preflight.json?.ready, true, `Offer not ready: ${preflight.text}`)
  const batch = await call(rpcPath('marketplace_prepare_order_media'), { key: anon, token: seller.token, method: 'POST', body: { p_offer: offerId, p_actor: seller.id, p_command: acceptCommand } })
  assert.equal(batch.status, 403, `Order media authenticated ACL: ${batch.text}`)
  assert.match(batch.text, /permission denied/i, 'Order media must remain server-only.')
  const serverBatch = await call(rpcPath('marketplace_prepare_order_media'), { key: service, method: 'POST', body: { p_offer: offerId, p_actor: seller.id, p_command: acceptCommand } })
  assert.equal(serverBatch.status, 200, `Order media server prepare: ${serverBatch.text}`)
  assert.ok(serverBatch.json?.id && Array.isArray(serverBatch.json?.assets), 'Order media batch incomplete.')
  let verifiedBatch = serverBatch.json
  for (const asset of serverBatch.json.assets) {
    const sourcePath = `/storage/v1/object/${encodeURIComponent(asset.source_bucket)}/${asset.source_path.split('/').map(encodeURIComponent).join('/')}`
    const source = await download(sourcePath, service)
    assert.equal(source.status, 200, 'Order media source read failed.')
    assert.ok(['image/jpeg', 'image/png', 'image/webp'].includes(source.contentType), `Order media MIME rejected: ${source.contentType}`)
    assert.ok(source.body.length > 0 && source.body.length <= 3145728, 'Order media size invalid.')
    const signature = source.contentType === 'image/png' ? source.body.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) : source.contentType === 'image/jpeg' ? source.body.subarray(0, 3).equals(Buffer.from([255,216,255])) : source.body.subarray(0, 4).toString('ascii') === 'RIFF'
    assert.ok(signature, 'Order media file signature invalid.')
    const destinationPath = `/storage/v1/object/order-snapshot-media/${asset.path.split('/').map(encodeURIComponent).join('/')}`
    const copied = await upload(destinationPath, service, service, source.body, source.contentType)
    assert.ok([200, 201, 409].includes(copied.status), `Order media copy: ${copied.text}`)
    const destination = await download(destinationPath, service)
    assert.equal(destination.status, 200, 'Order media destination read failed.')
    assert.equal(destination.contentType, source.contentType, 'Order media MIME changed during copy.')
    assert.equal(destination.body.length, source.body.length, 'Order media byte length changed during copy.')
    const sha = createHash('sha256').update(destination.body).digest('hex')
    assert.equal(sha, createHash('sha256').update(source.body).digest('hex'), 'Order media SHA256 changed during copy.')
    const verified = await call(rpcPath('marketplace_verify_order_media'), { key: service, method: 'POST', body: { p_asset: asset.id, p_mime: destination.contentType, p_size: destination.body.length, p_sha: sha } })
    assert.equal(verified.status, 200, `Order media server verify: ${verified.text}`)
    verifiedBatch = verified.json
  }
  assert.equal(verifiedBatch?.state, 'prepared', 'Order media batch must be prepared before acceptance.')
  const accepted = await call(rpcPath('marketplace_accept_offer'), { key: anon, token: seller.token, method: 'POST', body: { p_offer_id: offerId, p_client_action_id: acceptCommand, p_media_batch: serverBatch.json.id } })
  assert.equal(accepted.status, 200, `Offer accept: ${accepted.text}`)
  const orderId = accepted.json?.id
  assert.ok(orderId, 'Offer accept returned no Order identity.')
  const buyerAgreement = await call(rpcPath('marketplace_confirm_order_agreement'), { key: anon, token: buyer.token, method: 'POST', body: { p_order_id: orderId } })
  assert.equal(buyerAgreement.status, 200, `Buyer agreement: ${buyerAgreement.text}`)
  const sellerAgreement = await call(rpcPath('marketplace_confirm_order_agreement'), { key: anon, token: seller.token, method: 'POST', body: { p_order_id: orderId } })
  assert.equal(sellerAgreement.status, 200, `Seller agreement: ${sellerAgreement.text}`)
  const credential = await call(rpcPath('marketplace_handoff_credential'), { key: anon, token: buyer.token, method: 'POST', body: { p_order_id: orderId } })
  assert.equal(credential.status, 200, `Buyer handoff credential: ${credential.text}`)
  assert.equal(credential.json?.available, true, 'Handoff credential unavailable after Agreement.')
  assert.match(String(credential.json?.code || ''), /^\d{6}$/, 'Numeric handoff credential unavailable.')
  const handoff = await call(rpcPath('marketplace_verify_handoff'), { key: anon, token: seller.token, method: 'POST', body: {
    p_order_id: orderId, p_channel: 'code', p_credential: credential.json.code, p_client_action_id: randomUUID(),
  } })
  assert.equal(handoff.status, 200, `Seller handoff verification: ${handoff.text}`)
  assert.equal(handoff.json?.verified, true, `Seller handoff did not verify: ${handoff.text}`)
  const order = await call(`/rest/v1/orders?id=eq.${encodeURIComponent(orderId)}&select=id,lifecycle_status,fulfillment_status,holds_listing`, { key: anon, token: buyer.token })
  assert.equal(order.status, 200, `Completed Order read: ${order.text}`)
  assert.equal(order.json?.[0]?.lifecycle_status, 'completed', `Order did not complete: ${order.text}`)
  const eligibility = await call(rpcPath('marketplace_review_eligibility'), { key: anon, token: buyer.token, method: 'POST', body: { p_order_id: orderId, p_subject_type: 'resale_seller' } })
  assert.equal(eligibility.status, 200, `Review eligibility: ${eligibility.text}`)
  assert.equal(eligibility.json?.eligible, true, `Completed buyer should be eligible: ${eligibility.text}`)
  const sellerIneligible = await call(rpcPath('marketplace_review_eligibility'), { key: anon, token: seller.token, method: 'POST', body: { p_order_id: orderId, p_subject_type: 'resale_seller' } })
  assert.equal(sellerIneligible.status, 200, `Seller eligibility lookup: ${sellerIneligible.text}`)
  assert.equal(sellerIneligible.json?.eligible, false, `Seller must not be eligible: ${sellerIneligible.text}`)
  const serviceReview = { subjectType: 'resale_seller', ratingUnits: 9, comment: 'Responsive seller.', quickTags: ['Responsive'], actionId: randomUUID() }
  const productReview = { subjectType: 'resale_product', ratingUnits: 7, comment: '', quickTags: [], actionId: randomUUID() }
  const submitted = await call(rpcPath('marketplace_submit_order_review_pair'), { key: anon, token: buyer.token, method: 'POST', body: { p_order_id: orderId, p_service: serviceReview, p_product: productReview } })
  assert.equal(submitted.status, 200, `Review pair submit: ${submitted.text}`)
  assert.equal(Array.isArray(submitted.json) && submitted.json.length, 2, `Review pair result invalid: ${submitted.text}`)
  const sellerReviewId = submitted.json?.[0]?.reviewId
  assert.ok(sellerReviewId, 'Service review identity missing.')
  const replay = await call(rpcPath('marketplace_submit_order_review_pair'), { key: anon, token: buyer.token, method: 'POST', body: { p_order_id: orderId, p_service: serviceReview, p_product: productReview } })
  assert.equal(replay.status, 200, `Review pair replay: ${replay.text}`)
  assert.equal(replay.json?.[0]?.idempotent, true, 'Review replay must be idempotent.')
  const saved = await call(rpcPath('marketplace_get_order_reviews'), { key: anon, token: buyer.token, method: 'POST', body: { p_order_id: orderId } })
  assert.equal(saved.status, 200, `Saved Reviews: ${saved.text}`)
  assert.equal(saved.json?.length, 2, `Saved review count incorrect: ${saved.text}`)
  const summary = await call(rpcPath('marketplace_get_review_summary'), { key: anon, method: 'POST', body: { p_subject_type: 'resale_seller', p_subject_id: seller.id } })
  assert.equal(summary.status, 200, `Review summary: ${summary.text}`)
  assert.equal(summary.json?.reviewCount, 1, `Review summary count incorrect: ${summary.text}`)
  assert.equal(summary.json?.averageRating, 4.5, `Half-star review summary incorrect: ${summary.text}`)
  const reply = await call(rpcPath('marketplace_submit_review_reply'), { key: anon, token: seller.token, method: 'POST', body: { p_review_id: sellerReviewId, p_reply: 'Thank you for the feedback.' } })
  assert.equal(reply.status, 200, `Seller reply: ${reply.text}`)
  const publicReviews = await call(rpcPath('marketplace_get_public_reviews'), { key: anon, method: 'POST', body: { p_subject_type: 'resale_seller', p_subject_id: seller.id, p_limit: 10, p_before: null, p_before_id: null } })
  assert.equal(publicReviews.status, 200, `Public Reviews: ${publicReviews.text}`)
  assert.equal(publicReviews.json?.[0]?.ratingUnits, 9, `Public review rating missing: ${publicReviews.text}`)
  assert.equal(publicReviews.json?.[0]?.reply?.reply, 'Thank you for the feedback.', `Public reply missing: ${publicReviews.text}`)
  const photoOrder = await completedResaleOrder({ seller, buyer, anon, service, meeting: verifiedMeeting, suffix: randomUUID().slice(0, 8) })
  const photoAction = randomUUID()
  const webp = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAADQAQCdASoBAAEAAUAmJaQAA3AA/vuUAAA=', 'base64')
  const photoSha = createHash('sha256').update(webp).digest('hex')
  const preparedPhoto = await call(rpcPath('marketplace_prepare_review_photo_upload'), { key: anon, token: buyer.token, method: 'POST', body: { p_order_id: photoOrder.orderId, p_subject_type: 'resale_product', p_action_id: photoAction, p_slot: 1, p_stored_sha256: photoSha } })
  assert.equal(preparedPhoto.status, 200, `Review photo prepare: ${preparedPhoto.text}`)
  assert.equal(preparedPhoto.json, true, `Review photo reservation rejected: ${preparedPhoto.text}`)
  const photoPath = `${buyer.id}/${photoOrder.orderId}/${photoAction}/1.webp`
  const uploadedPhoto = await upload(`/storage/v1/object/review-photos/${photoPath.split('/').map(encodeURIComponent).join('/')}`, service, service, webp, 'image/webp')
  assert.ok([200, 201].includes(uploadedPhoto.status), `Review photo server upload: ${uploadedPhoto.text}`)
  const committedPhoto = await call(rpcPath('marketplace_commit_review_photo_upload'), { key: anon, token: buyer.token, method: 'POST', body: { p_order_id: photoOrder.orderId, p_action_id: photoAction, p_slot: 1, p_stored_sha256: photoSha } })
  assert.equal(committedPhoto.status, 200, `Review photo commit: ${committedPhoto.text}`)
  assert.equal(committedPhoto.json, true, `Review photo commit rejected: ${committedPhoto.text}`)
  const photoService = { subjectType: 'resale_seller', ratingUnits: 10, comment: '', quickTags: [], actionId: randomUUID() }
  const photoProduct = { subjectType: 'resale_product', ratingUnits: 8, comment: 'Photo review.', quickTags: ['As described'], actionId: photoAction }
  const submittedPhotos = await call(rpcPath('marketplace_submit_order_review_with_photos'), { key: anon, token: buyer.token, method: 'POST', body: { p_order_id: photoOrder.orderId, p_service: photoService, p_product: photoProduct, p_photo_count: 1 } })
  assert.equal(submittedPhotos.status, 200, `Review with photo submit: ${submittedPhotos.text}`)
  const productReviewId = submittedPhotos.json?.[1]?.reviewId
  assert.ok(productReviewId, 'Product photo review identity missing.')
  const publicPhotoUrls = await call(rpcPath('marketplace_get_review_photo_urls'), { key: anon, method: 'POST', body: { p_review_ids: [productReviewId] } })
  assert.equal(publicPhotoUrls.status, 200, `Review photo public projection: ${publicPhotoUrls.text}`)
  assert.equal(publicPhotoUrls.json?.[productReviewId]?.length, 1, `Review photo projection missing: ${publicPhotoUrls.text}`)
  const trial = await call(rpcPath('marketplace_claim_shop_trial'), { key: anon, token: seller.token, method: 'POST', body: { p_action_id: randomUUID() } })
  assert.equal(trial.status, 200, `Shop Trial claim: ${trial.text}`)
  const legacyShop = await call(rpcPath('marketplace_create_shop'), { key: anon, token: seller.token, method: 'POST', body: { p_input: { name: 'Isolated Review Shop', category: 'Electronics', description: 'Local isolated Shop review fixture.' } } })
  assert.equal(legacyShop.status, 403, `Legacy Shop admission: ${legacyShop.text}`)
  assert.match(legacyShop.text, /Approved Shop account required/i, 'Legacy admission guard changed unexpectedly.')
  const shop = await call(rpcPath('marketplace_provision_initial_paid_shop'), { key: anon, token: seller.token, method: 'POST', body: { p_input: { name: 'Isolated Review Shop', category: 'Electronics', description: 'Local isolated Shop review fixture.' }, p_action_id: randomUUID() } })
  assert.equal(shop.status, 200, `Shop creation: ${shop.text}`)
  const shopId = shop.json?.[0]?.id
  assert.ok(shopId, 'Shop creation returned no identity.')
  const shopListing = await call(rpcPath('marketplace_create_shop_listing'), { key: anon, token: seller.token, method: 'POST', body: { p_client_action_id: randomUUID(), p_input: {
    title: 'Isolated Shop Review Product', description: 'Local isolated Shop review product.', price_cents: 2200, currency: 'CAD', category: 'Electronics', expected_image_count: 1,
    preferred_payment_mode: 'external', preferred_fulfillment: 'ON_CAMPUS', meeting_area: verifiedMeeting.meeting_area, meeting_location: verifiedMeeting.meeting_location, meeting_location_provider: verifiedMeeting.meeting_location_provider, meeting_place_id: verifiedMeeting.meeting_place_id, estimated_delivery_fee_cents: 0,
  } } })
  assert.equal(shopListing.status, 200, `Shop product creation: ${shopListing.text}`)
  const shopListingId = shopListing.json
  assert.match(String(shopListingId || ''), /^[0-9a-f-]{36}$/i, 'Shop product identity missing.')
  const shopImage = await call('/rest/v1/listing_images', { key: anon, token: seller.token, method: 'POST', body: { listing_id: shopListingId, slot: 1 } })
  assert.equal(shopImage.status, 201, `Shop product image reserve: ${shopImage.text}`)
  const shopImageRow = shopImage.json?.[0]
  const shopPixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADElEQVR42mNk+M/wHwAF/gL+8eAG9wAAAABJRU5ErkJggg==', 'base64')
  const shopStored = await upload(`/storage/v1/object/${encodeURIComponent(shopImageRow.storage_bucket)}/${shopImageRow.path.split('/').map(encodeURIComponent).join('/')}`, anon, seller.token, shopPixel, 'image/png')
  assert.ok(shopStored.status >= 200 && shopStored.status < 300, `Shop product image upload: ${shopStored.text}`)
  const shopAttached = await call(`/rest/v1/listing_images?id=eq.${encodeURIComponent(shopImageRow.id)}`, { key: anon, token: seller.token, method: 'PATCH', body: { ready: true } })
  assert.equal(shopAttached.status, 200, `Shop product image attach: ${shopAttached.text}`)
  const shopFinalized = await call(rpcPath('marketplace_finalize_listing'), { key: anon, token: seller.token, method: 'POST', body: { listing_id: shopListingId } })
  assert.equal(shopFinalized.status, 200, `Shop product finalize: ${shopFinalized.text}`)
  const shopConversation = await call(rpcPath('marketplace_find_or_create_conversation'), { key: anon, token: buyer.token, method: 'POST', body: { p_listing_id: shopListingId } })
  assert.equal(shopConversation.status, 200, `Shop conversation: ${shopConversation.text}`)
  const shopTerms = { item_amount_cents: 2200, fulfillment: 'on_campus', payment_mode: 'external', payment_mode_version: 1, meetup_location: verifiedMeeting.meeting_location, meetup_location_provider: verifiedMeeting.meeting_location_provider, meetup_place_id: verifiedMeeting.meeting_place_id, scheduled_at: nextQuarter(), note: 'Local isolated Shop order test.' }
  const shopOffer = await call(rpcPath('marketplace_submit_offer'), { key: anon, token: buyer.token, method: 'POST', body: { p_conversation_id: shopConversation.json?.id, p_terms: shopTerms, p_client_action_id: randomUUID(), p_comparison_offer_id: null, p_kind: 'create' } })
  assert.equal(shopOffer.status, 200, `Shop offer: ${shopOffer.text}`)
  const shopOfferId = shopOffer.json?.id, shopCommand = randomUUID()
  const shopPreflight = await call(rpcPath('marketplace_offer_accept_preflight'), { key: anon, token: seller.token, method: 'POST', body: { p_offer_id: shopOfferId, p_client_action_id: shopCommand } })
  assert.equal(shopPreflight.status, 200, `Shop offer preflight: ${shopPreflight.text}`)
  const shopBatch = await call(rpcPath('marketplace_prepare_order_media'), { key: service, method: 'POST', body: { p_offer: shopOfferId, p_actor: seller.id, p_command: shopCommand } })
  assert.equal(shopBatch.status, 200, `Shop order media prepare: ${shopBatch.text}`)
  for (const asset of shopBatch.json?.assets || []) {
    const source = await download(`/storage/v1/object/${encodeURIComponent(asset.source_bucket)}/${asset.source_path.split('/').map(encodeURIComponent).join('/')}`, service)
    const copied = await upload(`/storage/v1/object/order-snapshot-media/${asset.path.split('/').map(encodeURIComponent).join('/')}`, service, service, source.body, source.contentType)
    assert.ok([200, 201, 409].includes(copied.status), `Shop snapshot copy: ${copied.text}`)
    const verified = await call(rpcPath('marketplace_verify_order_media'), { key: service, method: 'POST', body: { p_asset: asset.id, p_mime: source.contentType, p_size: source.body.length, p_sha: createHash('sha256').update(source.body).digest('hex') } })
    assert.equal(verified.status, 200, `Shop media verify: ${verified.text}`)
  }
  const shopAccepted = await call(rpcPath('marketplace_accept_offer'), { key: anon, token: seller.token, method: 'POST', body: { p_offer_id: shopOfferId, p_client_action_id: shopCommand, p_media_batch: shopBatch.json?.id } })
  assert.equal(shopAccepted.status, 200, `Shop offer accept: ${shopAccepted.text}`)
  const shopOrderId = shopAccepted.json?.id
  for (const session of [buyer, seller]) {
    const agreement = await call(rpcPath('marketplace_confirm_order_agreement'), { key: anon, token: session.token, method: 'POST', body: { p_order_id: shopOrderId } })
    assert.equal(agreement.status, 200, `Shop agreement: ${agreement.text}`)
  }
  const shopCredential = await call(rpcPath('marketplace_handoff_credential'), { key: anon, token: buyer.token, method: 'POST', body: { p_order_id: shopOrderId } })
  assert.equal(shopCredential.status, 200, `Shop credential: ${shopCredential.text}`)
  const shopHandoff = await call(rpcPath('marketplace_verify_handoff'), { key: anon, token: seller.token, method: 'POST', body: { p_order_id: shopOrderId, p_channel: 'code', p_credential: shopCredential.json?.code, p_client_action_id: randomUUID() } })
  assert.equal(shopHandoff.status, 200, `Shop handoff: ${shopHandoff.text}`)
  const shopServiceReview = { subjectType: 'shop', ratingUnits: 8, comment: 'Great Shop service.', quickTags: ['Fast'], actionId: randomUUID() }
  const shopProductReview = { subjectType: 'shop_product', ratingUnits: 9, comment: '', quickTags: [], actionId: randomUUID() }
  const shopReviews = await call(rpcPath('marketplace_submit_order_review_pair'), { key: anon, token: buyer.token, method: 'POST', body: { p_order_id: shopOrderId, p_service: shopServiceReview, p_product: shopProductReview } })
  assert.equal(shopReviews.status, 200, `Shop review pair: ${shopReviews.text}`)
  assert.equal(shopReviews.json?.length, 2, `Shop review pair invalid: ${shopReviews.text}`)
  const shopReply = await call(rpcPath('marketplace_submit_review_reply'), { key: anon, token: seller.token, method: 'POST', body: { p_review_id: shopReviews.json?.[0]?.reviewId, p_reply: 'Thank you for reviewing our Shop.' } })
  assert.equal(shopReply.status, 200, `Shop reply: ${shopReply.text}`)
  console.log(JSON.stringify({ target: base, resaleCompletedReviewPhotoFlow: 'PASS', shopTrial: 'PASS', shopProvision: 'PASS', shopListingPublished: 'PASS', shopCompletedOrder: 'PASS', shopReviewPair: 'PASS', shopReply: 'PASS', listingId, orderId, photoOrderId: photoOrder.orderId, shopId, shopListingId, shopOrderId }))
}
main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1 })
