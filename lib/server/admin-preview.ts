// Only a harmless UI preview can be enabled here; never use this as API authorization.
export function allowAdminPreview(environment: string | undefined, preview: unknown, host: string | undefined, remote: string | undefined): boolean {
  return environment === 'development' && preview === '1'
    && typeof host === 'string' && /^(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]{1,5})?$/i.test(host)
    && (remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1')
}
