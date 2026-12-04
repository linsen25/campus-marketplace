const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const ts = require('typescript')
const root = path.resolve(__dirname, '..')
const file = path.join(root, 'lib/server/content-safety-review-write.ts')
const calls = []
let providerStatus = 'allow',
  preflight = 'new',
  preflightError = null,
  signError = null,
  contract = 'missing',
  contractError = null
class ListingApiError extends Error {
  constructor(message, status) {
    super(message)
    this.status = status
  }
}
const m = new Module(file, module)
m.require = (name) => {
  if (name === '@supabase/supabase-js')
    return {
      createClient: () => ({
        rpc: async (name, args) => {
          calls.push(['sign', name, args])
          return { error: signError }
        },
      }),
    }
  if (name === '@/lib/listing-validation') return { ListingApiError }
  if (name === './content-safety-decision')
    return { policyVersion: 'uu-public-content-draft-1' }
  if (name === './content-safety-public-text')
    return {
      inspectPublicText: async (identity, text) => {
        calls.push(['provider', identity, text])
        return {
          subject: { ...identity, digest: 'a'.repeat(64) },
          decision: {
            status:
              providerStatus === 'unavailable' ? 'review' : providerStatus,
          },
          evidence: [
            {
              check: 'harmful_content',
              status: providerStatus,
              expiresAt: Date.now() + 899000,
            },
          ],
        }
      },
    }
  throw Error('Unexpected import ' + name)
}
m._compile(
  ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText,
  file
)
const { prepareReviewText, prepareReviewReply, normalizedReviewComment } =
  m.exports
const client = {
  rpc: async (name, args) => {
    if (name === 'marketplace_review_content_safety_status') {
      calls.push(['contract', name, args])
      return {
        data: contract === 'present',
        error:
          contractError ||
          (contract === 'missing' ? { code: 'PGRST202' } : null),
      }
    }
    calls.push(['preflight', name, args])
    return {
      data: name.includes('reply') ? true : preflight,
      error: preflightError,
    }
  },
}
const owner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  order = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const r = {
  subjectType: 'resale_seller',
  ratingUnits: 10,
  comment: ' good ',
  quickTags: ['Friendly'],
  actionId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
}
async function main() {
  process.env.UU_REVIEW_CONTENT_SAFETY_ENABLED = '0'
  await prepareReviewText(client, owner, order, [r])
  assert.deepEqual(
    calls.map((c) => c[0]),
    ['contract']
  )
  calls.length = 0
  process.env.UU_REVIEW_CONTENT_SAFETY_ENABLED = '1'
  await assert.rejects(
    prepareReviewText(client, owner, order, [r]),
    (e) => e.status === 503
  )
  assert.deepEqual(
    calls.map((c) => c[0]),
    ['contract']
  )
  calls.length = 0
  contract = 'present'
  process.env.NEXT_PUBLIC_SUPABASE_URL =
    'https://uqhyjpjiznpgomuizfqe.supabase.co'
  process.env.SUPABASE_SECRET_KEY = 'sb_secret_synthetic_mock_only'
  assert.equal(normalizedReviewComment('  good\t '), 'good\t')
  await prepareReviewText(client, owner, order, [r])
  assert.deepEqual(
    calls.map((c) => c[0]),
    ['contract', 'preflight', 'provider', 'sign']
  )
  assert.equal(calls[2][2], 'good')
  assert.equal(calls[3][2].p_subject_key, order + ':resale_seller')
  assert.equal(calls[3][2].p_owner_id, owner)
  calls.length = 0
  preflight = 'existing'
  await prepareReviewText(client, owner, order, [r])
  assert.deepEqual(
    calls.map((c) => c[0]),
    ['contract', 'preflight']
  )
  calls.length = 0
  preflight = 'new'
  await prepareReviewText(client, owner, order, [{ ...r, comment: '   ' }])
  assert.deepEqual(
    calls.map((c) => c[0]),
    ['contract', 'preflight']
  )
  calls.length = 0
  preflightError = { code: '42501' }
  await assert.rejects(
    prepareReviewText(client, owner, order, [r]),
    (e) => e.status === 403
  )
  assert.deepEqual(
    calls.map((c) => c[0]),
    ['contract', 'preflight']
  )
  preflightError = null
  for (const status of ['review', 'reject', 'unavailable']) {
    calls.length = 0
    providerStatus = status
    await assert.rejects(
      prepareReviewText(client, owner, order, [r]),
      (e) => e.status === (status === 'unavailable' ? 503 : 422)
    )
    assert.equal(calls[3][2].p_decision, status)
  }
  providerStatus = 'allow'
  calls.length = 0
  signError = { code: 'PGRST202' }
  await assert.rejects(
    prepareReviewText(client, owner, order, [r]),
    (e) => e.status === 503
  )
  signError = null
  calls.length = 0
  await prepareReviewReply(client, owner, order, 'Thanks')
  assert.equal(calls[3][2].p_surface, 'review_reply')
  assert.equal(calls[3][2].p_subject_key, order)
  const sql = fs.readFileSync(
    path.join(root, 'docs/content-safety-review-authority-candidate.sql'),
    'utf8'
  )
  const tf = path.join(root, 'types/review.ts')
  const tm = new Module(tf, module)
  tm._compile(
    ts.transpileModule(fs.readFileSync(tf, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS },
    }).outputText,
    tf
  )
  for (const s of ['resale_seller', 'shop', 'shop_product', 'resale_product'])
    for (const r of [1, 5, 8])
      for (const f of ['on_campus', 'delivery', 'unknown']) {
        const a = tm.exports.reviewTagChoices(
          s,
          r,
          f === 'unknown' ? undefined : f
        )
        assert(
          sql.includes(
            `('${s}',${r},'${f}',array[${a.map((x) => "'" + x.replace(/'/g, "''") + "'").join(',')}]::text[])`
          )
        )
      }
  const migration = fs.readFileSync(
    path.join(
      root,
      'supabase/migrations/20261204090431_review_content_safety_write_authority.sql'
    ),
    'utf8'
  )
  for (const s of ['resale_seller', 'shop', 'shop_product', 'resale_product'])
    for (const r of [1, 5, 8])
      for (const f of ['on_campus', 'delivery', 'unknown']) {
        const a = tm.exports.reviewTagChoices(
          s,
          r,
          f === 'unknown' ? undefined : f
        )
        assert(
          migration.includes(
            `('${s}',${r},'${f}',array[${a.map((x) => "'" + x.replace(/'/g, "''") + "'").join(',')}]::text[])`
          )
        )
      }
  assert(migration.includes('marketplace_review_content_safety_status'))
  assert(
    migration.includes('before insert or update on marketplace_private.reviews')
  )
  assert(
    migration.includes(
      'before insert or update on marketplace_private.review_replies'
    )
  )
  const replyApi = fs.readFileSync(
    path.join(root, 'pages/api/reviews/[reviewId]/reply.ts'),
    'utf8'
  )
  assert.match(replyApi, /prepareReviewReply/)
  assert.match(replyApi, /marketplace_submit_review_reply/)
  console.log(
    'PASS review safety helper contract detection/preflight/provider/receipt, replay, blank, denial, outage, reply; 36 SQL whitelist rows match shared TS; direct Reply API uses guarded path; mock only'
  )
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
