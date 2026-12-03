export const resaleSellerTextLimits = { about: 240, story: 2000 } as const
export type ResaleSellerText = { about: string; story: string }
export type ResaleSellerField = keyof ResaleSellerText
export type ResaleSellerDetails = ResaleSellerText & {
  emailVerified: boolean
  uwoVerified: boolean
  memberSince: string
}

export function validateResaleSellerText(field: ResaleSellerField, value: unknown): string {
  if (typeof value !== 'string' || Array.from(value).length > resaleSellerTextLimits[field])
    throw new Error(`Use at most ${resaleSellerTextLimits[field]} characters.`)
  const control = field === 'about' ? /[\u0000-\u001f\u007f-\u009f]/ : /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/
  if (control.test(value)) throw new Error('Remove unsupported control characters.')
  return value.trim()
}

export function parseResaleSellerText(input: unknown): ResaleSellerText {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid seller profile.')
  const row = input as Record<string, unknown>
  return { about: validateResaleSellerText('about', row.about), story: validateResaleSellerText('story', row.story) }
}

export function parseResaleSellerDetails(input: unknown): ResaleSellerDetails {
  const text = parseResaleSellerText(input)
  const row = input as Record<string, unknown>
  if (typeof row.emailVerified !== 'boolean' || typeof row.uwoVerified !== 'boolean' ||
      typeof row.memberSince !== 'string' || !Number.isFinite(Date.parse(row.memberSince)))
    throw new Error('Invalid seller verification details.')
  return { ...text, emailVerified: row.emailVerified, uwoVerified: row.uwoVerified, memberSince: row.memberSince }
}

export function parseResaleSellerEdit(input: unknown): { field: ResaleSellerField; value: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid seller profile edit.')
  const body = input as Record<string, unknown>
  if (Object.keys(body).length !== 2 || (body.field !== 'about' && body.field !== 'story') || !Object.hasOwn(body, 'value'))
    throw new Error('Invalid seller profile edit.')
  return { field: body.field, value: validateResaleSellerText(body.field, body.value) }
}
