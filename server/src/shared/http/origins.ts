const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/**
 * A browser origin on this machine, on any port: http://localhost:5174 when Vite moves off a busy 5173.
 * Only trusted outside production, and only when ALLOWED_ORIGINS itself names a local origin.
 */
export const isLoopbackOrigin = (origin: string) => {
  try {
    const url = new URL(origin)
    return (url.protocol === 'http:' || url.protocol === 'https:') && LOOPBACK_HOSTS.has(url.hostname) && url.origin === origin
  } catch { return false }
}
