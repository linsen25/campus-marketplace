// The supplied Velora rules are shared by the form and authoritative API checks.
export const passwordRules = [
  {
    label: '8+ characters, no spaces',
    test: (value: string) => value.length >= 8 && !/\s/u.test(value),
  },
  {
    label: '1 uppercase letter',
    test: (value: string) => /[A-Z]/.test(value),
  },
  { label: '1 number', test: (value: string) => /\d/.test(value) },
  {
    label: '1 symbol',
    test: (value: string) =>
      new RegExp('[\\p{P}\\p{S}]', 'u').test(value),
  },
]

export function validSignupPassword(value: unknown): value is string {
  return (
    typeof value === 'string' && passwordRules.every((rule) => rule.test(value))
  )
}


// UU treats only the two exclamation-mark widths as equivalent. Do not use NFKC,
// trim, or case folding on credentials.
export function canonicalPassword(value: string): string {
  return value.replace(/！/gu, '!')
}

export function passwordsMatch(left: string, right: string): boolean {
  return canonicalPassword(left) === canonicalPassword(right)
}

// Exact input first preserves existing credentials. One alternate only, and only
// after a definitive invalid-credentials response. Provider rate limits still apply.
export async function verifyPasswordWidth<
  T extends { error: { status?: number; code?: string } | null }
>(password: string, signIn: (value: string) => Promise<T>) {
  const result = await signIn(password)
  if (result.error?.status !== 400 || result.error.code !== 'invalid_credentials')
    return { result, verifiedPassword: password }
  const canonical = canonicalPassword(password)
  const alternate = canonical !== password ? canonical : password.replace(/!/g, '！')
  if (alternate === password) return { result, verifiedPassword: password }
  return { result: await signIn(alternate), verifiedPassword: alternate }
}
