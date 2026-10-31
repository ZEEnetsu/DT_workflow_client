/**
 * How a browser proves it is an approved device: a fingerprint of the machine plus a signature from a key the
 * browser can't export. The client builds the message, the server rebuilds it and checks the signature. This file is
 * kept identical in server/src/shared/domain/device-proof.ts and client/src/domain/device-proof.ts (a server test
 * checks it).
 */

/** A change in any of these sends an approved device back for re-approval. */
export const LOCKING_KEYS = ['platform', 'cores', 'memory', 'gpuVendor', 'gpuRenderer', 'touchPoints', 'colorDepth', 'timezone'] as const
/** Shown to the Developer, never re-locks: docking a laptop or updating the browser changes them. */
export const INFO_KEYS = ['screen', 'pixelRatio', 'languages', 'browser', 'canvas'] as const
export const FINGERPRINT_KEYS = [...LOCKING_KEYS, ...INFO_KEYS] as const

export type FingerprintKey = (typeof FINGERPRINT_KEYS)[number]
export type Fingerprint = Record<FingerprintKey, string>

export const FINGERPRINT_LABELS: Record<FingerprintKey, string> = {
  platform: 'Operating system',
  cores: 'CPU cores',
  memory: 'Memory (GB)',
  gpuVendor: 'Graphics vendor',
  gpuRenderer: 'Graphics card',
  touchPoints: 'Touch points',
  colorDepth: 'Colour depth',
  timezone: 'Time zone',
  screen: 'Screen',
  pixelRatio: 'Pixel ratio',
  languages: 'Languages',
  browser: 'Browser',
  canvas: 'Canvas render',
}

export const FINGERPRINT_VALUE_MAX = 200

/** What the browser signs for each kind of check. */
export const PROOF_PURPOSES = ['hello', 'request', 'login', 'prove'] as const
export type ProofPurpose = (typeof PROOF_PURPOSES)[number]

/** Fixed key order, so both sides produce the same text. */
export const fingerprintText = (fingerprint: Fingerprint) => JSON.stringify(FINGERPRINT_KEYS.map((key) => [key, fingerprint[key]]))
export const lockingText = (fingerprint: Fingerprint) => JSON.stringify(LOCKING_KEYS.map((key) => [key, fingerprint[key]]))

/** The exact text the device key signs: purpose and single-use server nonce bind the signature to this one check. */
export const proofMessage = (purpose: ProofPurpose, nonce: string, fingerprint: Fingerprint) => `dt-device-v1|${purpose}|${nonce}|${fingerprintText(fingerprint)}`

/** Request codes: Crockford base32 without I, L, O, U, so they read out clearly. */
export const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
export const CODE_LENGTH = 6

/** "k7p 4qx" / "K7P-4QX" / "K7P4QX" → "K7P4QX"; look-alike letters map to digits. */
export const normalizeRequestCode = (raw: string) => raw.toUpperCase().replace(/[\s-]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0')
/** "K7P4QX" → "K7P-4QX" */
export const formatRequestCode = (code: string) => (code.length === CODE_LENGTH ? `${code.slice(0, 3)}-${code.slice(3)}` : code)
