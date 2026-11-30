import { createClient } from '@supabase/supabase-js'

import { ListingApiError } from '@/lib/listing-validation'

const localApiUrl = 'http://127.0.0.1:55321'

function localTrialConfig() {
  const enabled =
    process.env.APP_ENV === 'local-trial' &&
    process.env.NEXT_PUBLIC_SUPABASE_URL === localApiUrl &&
    process.env.LOCAL_TRIAL_RESET_ENABLED === 'true'
  const email = process.env.LOCAL_TRIAL_TEST_EMAIL?.trim().toLowerCase()
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  return { enabled, email, key }
}

/**
 * Returns false rather than leaking why the local-only endpoint is absent.
 * This condition includes a fixed loopback URL: NODE_ENV alone is never an
 * authorization boundary for a destructive test fixture.
 */
export function canUseLocalTrialReset(): boolean {
  const { enabled, email, key } = localTrialConfig()
  return Boolean(enabled && email && key)
}

export async function resetLocalTrialMembership(input: {
  id: string
  email?: string | null
}) {
  const { enabled, email, key } = localTrialConfig()
  if (!enabled || !email || !key) throw new ListingApiError('Not found.', 404)
  if (!input.email || input.email.trim().toLowerCase() !== email)
    throw new ListingApiError('This local reset is limited to its test account.', 403)

  const client = createClient(localApiUrl, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data, error } = await client.rpc('marketplace_local_trial_reset', {
    p_owner: input.id,
  })
  if (error)
    throw new ListingApiError(
      error.code === '42501' || error.code === '23505'
        ? 'Local Trial reset was refused for this account.'
        : 'Local Trial reset is unavailable. Recreate the local test stack.',
      error.code === '42501' || error.code === '23505' ? 409 : 503
    )
  if (data?.outcome !== 'reset')
    throw new ListingApiError('Local Trial reset is unavailable. Recreate the local test stack.', 503)
}
