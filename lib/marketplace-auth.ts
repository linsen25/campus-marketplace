export function isWesternEmail(email: unknown): email is string {
  return typeof email === 'string' && /^[^\s@]+@uwo\.ca$/i.test(email.trim())
}

export function isValidEmail(email: unknown): email is string {
  return (
    typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
  )
}

// Accept only explicitly supported marketplace routes; never external URLs,
// protocol-relative paths, encoded separators, nested auth entries or fragments.
export function safeMarketplaceNext(value: unknown): string {
  if (typeof value !== 'string' || value.length > 2048 ||
      /[\\\u0000-\u0020\u007f#]/.test(value)) return '/home'
  const [path, ...parts] = value.split('?')
  if (parts.length > 1) return '/home'
  const allowedPath = /^(?:\/listings(?:\/[a-zA-Z0-9-]+(?:\/edit)?)?|\/profile\/listings|\/home|\/shop\/[A-Za-z0-9_]{3,20}|\/seller\/(?:[A-Za-z0-9_]{3,20}|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}))$/
  if (!allowedPath.test(path)) return '/home'
  const allowed = path === '/listings'
    ? ['search','category','subcategory','condition','minPrice','maxPrice','sort','status','page','shop','seller','product']
    : path === '/home' ? ['section','destination']
    : path.startsWith('/seller/') ? ['page'] : []
  if (!parts.length || !parts[0]) return path
  if (/%(?![0-9a-fA-F]{2})/.test(parts[0])) return '/home'
  const query = new URLSearchParams(parts[0])
  const clean = new URLSearchParams()
  for (const [key, item] of query) {
    if (!allowed.includes(key) || clean.has(key) ||
        item.length > 500 || /[\\\u0000-\u001f\u007f]/.test(item)) return '/home'
    clean.set(key, item)
  }
  return clean.size ? `${path}?${clean.toString()}` : path
}

export function marketplaceAuthEntry(next: unknown): string {
  return `/?auth=signin&next=${encodeURIComponent(safeMarketplaceNext(next))}`
}

export function marketplaceAuthDestination(next: unknown): string {
  const destination = safeMarketplaceNext(next)
  return destination === '/listings/new'
    ? '/home?section=create-listing'
    : destination
}
