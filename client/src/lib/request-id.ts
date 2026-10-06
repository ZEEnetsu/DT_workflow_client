/** Some LAN browser origins expose getRandomValues but not randomUUID. */
export function requestId(cryptoSource: Pick<Crypto, 'getRandomValues'> & Partial<Pick<Crypto, 'randomUUID'>> = globalThis.crypto): string {
  if (!cryptoSource?.getRandomValues) throw new Error('This browser cannot generate a secure request ID. Open the app through localhost or HTTPS.')
  if (cryptoSource.randomUUID) return cryptoSource.randomUUID()
  const bytes = cryptoSource.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
