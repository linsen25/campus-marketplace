// Dedicated manual moderation transport. No scheduler and no order notification changes.
declare const Deno: {
  env: { get: (name: string) => string | undefined }
  serve: (handler: (request: Request) => Promise<Response>) => void
}
const uu = 'https://uqhyjpjiznpgomuizfqe.supabase.co'
const uuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
async function withDeadline<T>(ms: number, task: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  try { return await task(controller.signal) }
  finally { clearTimeout(timer) }
}
Deno.serve(async request => {
  if (request.method !== 'POST') return reply(405, { error: 'Method not allowed.' })
  if (Deno.env.get('SUPABASE_URL') !== uu) return reply(503, { error: 'UU configuration required.' })
  const anon = Deno.env.get('SUPABASE_ANON_KEY'), service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const key = Deno.env.get('RESEND_API_KEY'), from = Deno.env.get('MODERATION_EMAIL_FROM') || Deno.env.get('AUTH_EMAIL_FROM')
  if (!anon || !service || !key || !from) return reply(503, { error: 'Email configuration required.' })
  try {
    const auth = request.headers.get('Authorization') || ''
    if (!/^Bearer [^\s]{1,8192}$/.test(auth)) return reply(401, { error: 'Sign in required.' })
    // Verify user against the live project's Auth server, not an untrusted decoded token.
    const { userResponse, user } = await withDeadline(10000, async signal => {
      const userResponse = await fetch(`${uu}/auth/v1/user`, { headers: { apikey: anon, Authorization: auth }, signal })
      return { userResponse, user: userResponse.ok ? await userResponse.json() : null }
    })
    if (!userResponse.ok) return reply(userResponse.status === 401 || userResponse.status === 403 ? 401 : 503, { error: 'Unable to verify account.' })
    if (!user) return reply(503, { error: 'Unable to verify account.' })
    if (!uuid(user.id) || !user.email_confirmed_at || user.role !== 'uu_admin_operator' || typeof user.email !== 'string' || !/^[a-z0-9_]{3,32}@admin\.uu\.invalid$/.test(user.email)) return reply(403, { error: 'Administrator sign-in required.' })
    const raw = await request.text()
    if (raw.length > 8192) return reply(400, { error: 'Invalid mail request.' })
    let parsed: unknown
    try { parsed = JSON.parse(raw) } catch { return reply(400, { error: 'Invalid mail request.' }) }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || Object.keys(parsed).some(k => !['reportId','instruction'].includes(k))) return reply(400, { error: 'Invalid mail request.' })
    const { reportId, instruction } = parsed as Record<string, unknown>
    if (!uuid(reportId) || (instruction !== null && (typeof instruction !== 'string' || Array.from(instruction.trim()).length < 1 || Array.from(instruction.trim()).length > 1000 || instruction.includes('\0')))) return reply(400, { error: 'Invalid mail request.' })
    const rpc = (name: string, payload: unknown) => withDeadline(10000, async signal => {
      const res = await fetch(`${uu}/rest/v1/rpc/${name}`, { method: 'POST', headers: { apikey: service, Authorization: `Bearer ${service}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal })
      const data = await res.json().catch(() => null)
      if (!res.ok) return { error: data?.code === '42501' ? 403 : data?.code === '23514' ? 400 : 503, data: null }
      return { error: 0, data }
    })
    const claim = await rpc('marketplace_admin_remediation_claim', { p_report_id: reportId, p_actor: user.id, p_instruction: instruction, p_from: from, p_test_recipient: Deno.env.get('RESEND_TEST_RECIPIENT') || null })
    if (claim.error) return reply(claim.error, { error: 'Unable to request remediation mail.' })
    const job = claim.data
    if (!job || typeof job.state !== 'string') return reply(503, { error: 'Invalid mail receipt.' })
    if (job.state !== 'claimed') {
      if (!['blocked','sending','retryable','accepted','failed'].includes(job.state)) return reply(503, { error: 'Invalid mail receipt.' })
      return reply(200, { reportId, viewerId: user.id, state: job.state, code: ['recipient_unavailable','email_opt_out','test_sender_recipient_restricted'].includes(job.code) ? job.code : null })
    }
    if (job.reportId !== reportId || !uuid(job.leaseId) || !job.envelope || typeof job.envelope.from !== 'string' || !Array.isArray(job.envelope.to) || job.envelope.to.length !== 1 || typeof job.envelope.to[0] !== 'string' || typeof job.envelope.text !== 'string' || job.envelope.subject !== 'UU moderation — correction requested') return reply(503, { error: 'Invalid mail lease.' })
    let providerId: string | null = null, failure: string | null = null, retry = false
    try {
      await withDeadline(10000, async signal => {
        const response = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Idempotency-Key': `uu-remediation/${reportId}` }, body: JSON.stringify(job.envelope), signal })
        if (response.ok) {
          const data = await response.json()
          if (typeof data?.id !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(data.id)) throw new Error('Unknown provider acknowledgement')
          providerId = data.id
        } else {
          // 409 can represent an in-flight idempotent request. Retry only the frozen envelope.
          retry = response.status === 409 || response.status === 429 || response.status >= 500
          failure = response.status === 429 ? 'rate_limited' : retry ? 'provider_unavailable' : 'provider_rejected'
        }
      })
    } catch { failure = 'timeout'; retry = true }
    const result = await rpc('marketplace_admin_remediation_finish', { p_report_id: reportId, p_actor: user.id, p_lease: job.leaseId, p_provider_id: providerId, p_error: failure, p_retry: retry })
    if (result.error || result.data !== true) return reply(503, { error: 'Mail outcome not confirmed. Refresh status before retrying.' })
    // Never expose envelopes, addresses, provider identifiers or raw errors to the browser.
    return reply(200, { reportId, viewerId: user.id, state: providerId ? 'accepted' : retry ? 'retryable' : 'failed', code: failure })
  } catch { return reply(503, { error: 'Mail service unavailable. Refresh status before retrying.' }) }
})
export {}
