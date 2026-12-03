// Negotiation stores the coarse Canadian postal area, never a full private address.
// This checks format only; it does not verify existence or deliverability.
export function destinationPostalPrefix(value: string): string | null {
  const code = value.toUpperCase().replace(/\s/g, '')
  if (!/^[ABCEGHJKLMNPRSTVXY][0-9][ABCEGHJKLMNPRSTVWXYZ](?:[0-9][ABCEGHJKLMNPRSTVWXYZ][0-9])?$/.test(code)) return null
  return code.slice(0, 3)
}
