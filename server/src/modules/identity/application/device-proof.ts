import { randomBytes, webcrypto } from 'node:crypto'
import type { Clock } from '../../../shared/application/clock.js'
import { proofMessage, type Fingerprint, type ProofPurpose } from '../../../shared/domain/device-proof.js'
import { DomainError } from '../../../shared/domain/errors.js'
import { fingerprintHash, keyThumbprint, normalizeFingerprint, normalizePublicKey, type DevicePublicKey } from '../domain/device.js'

/** What the browser sends with every device check. */
export interface DeviceProofInput {
  publicKey: unknown
  fingerprint: unknown
  nonce: string
  signature: string
}

export interface VerifiedProof {
  publicKey: DevicePublicKey
  thumbprint: string
  fingerprint: Fingerprint
  /** Server-computed hash of the locking components. */
  hash: string
}

export const CHALLENGE_SECONDS = 120

/**
 * Single-use nonces for device checks. Kept in memory: the API runs as one process, and a restart only means the
 * browser fetches a new nonce.
 */
export class ChallengeStore {
  private nonces = new Map<string, number>()

  constructor(private clock: Clock, private max = 20_000) {}

  issue() {
    this.purge()
    // Under a flood the oldest nonces go first; a real browser asks again.
    while (this.nonces.size >= this.max) this.nonces.delete(this.nonces.keys().next().value!)
    const nonce = randomBytes(32).toString('base64url')
    const expiresAt = this.clock.now().getTime() + CHALLENGE_SECONDS * 1000
    this.nonces.set(nonce, expiresAt)
    return { nonce, expiresAt: new Date(expiresAt) }
  }

  /** True once per issued, unexpired nonce. */
  take(nonce: string) {
    const expiresAt = this.nonces.get(nonce)
    this.nonces.delete(nonce)
    return expiresAt !== undefined && expiresAt > this.clock.now().getTime()
  }

  purge() {
    const now = this.clock.now().getTime()
    for (const [nonce, expiresAt] of this.nonces) if (expiresAt <= now) this.nonces.delete(nonce)
  }
}

const STALE = 'This device check expired. Reload the page.'

/** Checks the signature over purpose, nonce and fingerprint with the device's public key. The nonce is spent either way. */
export async function verifyDeviceProof(input: DeviceProofInput, purpose: ProofPurpose, challenges: ChallengeStore): Promise<VerifiedProof> {
  if (typeof input?.nonce !== 'string' || !challenges.take(input.nonce)) throw new DomainError('device_proof_required', STALE)
  const publicKey = normalizePublicKey(input.publicKey)
  const fingerprint = normalizeFingerprint(input.fingerprint)
  const signature = typeof input.signature === 'string' && /^[A-Za-z0-9_-]{86}$/.test(input.signature) ? Buffer.from(input.signature, 'base64url') : null
  if (!signature || signature.length !== 64) throw new DomainError('device_proof_required', STALE)
  let valid = false
  try {
    const key = await webcrypto.subtle.importKey('jwk', { ...publicKey, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
    valid = await webcrypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, signature, new TextEncoder().encode(proofMessage(purpose, input.nonce, fingerprint)))
  } catch {
    valid = false
  }
  if (!valid) throw new DomainError('device_proof_required', STALE)
  return { publicKey, thumbprint: keyThumbprint(publicKey), fingerprint, hash: fingerprintHash(fingerprint) }
}
