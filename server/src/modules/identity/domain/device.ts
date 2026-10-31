import { createHash, randomInt } from 'node:crypto'
import { DomainError } from '../../../shared/domain/errors.js'
import { cleanLine, lineIssue } from '../../../shared/domain/input-rules.js'
import {
  CODE_ALPHABET, CODE_LENGTH, FINGERPRINT_KEYS, FINGERPRINT_LABELS, FINGERPRINT_VALUE_MAX, LOCKING_KEYS, lockingText,
  type Fingerprint, type FingerprintKey,
} from '../../../shared/domain/device-proof.js'

/**
 * seen: signed in during Watch mode, never requested. pending: asked for approval (has a code).
 * approved: may be used by its accounts. changed: approved, but its fingerprint changed (has a code; waits for
 * re-approval). revoked: refused until the Developer approves it again.
 */
export const DEVICE_STATUSES = ['seen', 'pending', 'approved', 'changed', 'revoked'] as const
export type DeviceStatus = (typeof DEVICE_STATUSES)[number]

/** EC P-256 public key as the browser exports it; only these members are kept. */
export interface DevicePublicKey { kty: 'EC'; crv: 'P-256'; x: string; y: string }

export interface DeviceRecord {
  id: string
  /** RFC 7638 thumbprint of the public key: the device's identity. */
  thumbprint: string
  publicKey: DevicePublicKey
  /** The approved (or, before approval, the latest) fingerprint. */
  fingerprint: Fingerprint
  fingerprintHash: string
  /** What a changed device reports now; becomes the fingerprint on re-approval. */
  pendingFingerprint: Fingerprint | null
  status: DeviceStatus
  name: string | null
  requesterName: string | null
  requesterNote: string | null
  requestCode: string | null
  requestExpiresAt: Date | null
  firstIp: string | null
  lastIp: string | null
  userAgent: string | null
  lastSeenAt: Date
  lastSignInAt: Date | null
  createdAt: Date
  approvedAt: Date | null
  approvedBy: string | null
  revokedAt: Date | null
  revokedBy: string | null
}

export interface DeviceAssignment { deviceId: string; userId: string; assignedAt: Date; assignedBy: string | null }
export interface DeviceSighting { deviceId: string; userId: string; firstAt: Date; lastAt: Date; count: number }

export const REQUEST_HOURS = 24
export const UNUSED_DAYS = 30
export const DEVICE_NAME_MAX = 60
export const REQUESTER_NAME_MAX = 60
export const REQUESTER_NOTE_MAX = 200

export function newRequestCode(): string {
  let code = ''
  for (let index = 0; index < CODE_LENGTH; index++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]
  return code
}

const BASE64URL = /^[A-Za-z0-9_-]{43}$/

export function normalizePublicKey(input: unknown): DevicePublicKey {
  const key = (input ?? {}) as Partial<Record<keyof DevicePublicKey, unknown>>
  if (key.kty !== 'EC' || key.crv !== 'P-256' || typeof key.x !== 'string' || typeof key.y !== 'string' || !BASE64URL.test(key.x) || !BASE64URL.test(key.y)) {
    throw new DomainError('device_proof_required', 'This browser sent an unreadable device key. Reload the page.')
  }
  return { kty: 'EC', crv: 'P-256', x: key.x, y: key.y }
}

/** RFC 7638: SHA-256 over the required members in lexical order. */
export const keyThumbprint = (key: DevicePublicKey) => createHash('sha256').update(JSON.stringify({ crv: key.crv, kty: key.kty, x: key.x, y: key.y })).digest('base64url')

export function normalizeFingerprint(input: unknown): Fingerprint {
  const raw = (input ?? {}) as Record<string, unknown>
  const fingerprint = {} as Fingerprint
  for (const key of FINGERPRINT_KEYS) {
    const value = raw[key]
    if (typeof value !== 'string' || value.length > FINGERPRINT_VALUE_MAX) throw new DomainError('device_proof_required', 'This browser sent an unreadable device fingerprint. Reload the page.')
    fingerprint[key] = value
  }
  return fingerprint
}

/** Hash of the locking components only; computed here, never taken from the browser. */
export const fingerprintHash = (fingerprint: Fingerprint) => createHash('sha256').update(lockingText(fingerprint)).digest('hex')

export interface FingerprintChange { key: FingerprintKey; label: string; from: string; to: string; locking: boolean }

export function fingerprintDiff(before: Fingerprint, after: Fingerprint): FingerprintChange[] {
  return FINGERPRINT_KEYS.filter((key) => before[key] !== after[key]).map((key) => ({
    key, label: FINGERPRINT_LABELS[key], from: before[key], to: after[key], locking: (LOCKING_KEYS as readonly string[]).includes(key),
  }))
}

/** Keeps the approved locking components and refreshes the informational ones. */
export const withInfoFrom = (approved: Fingerprint, current: Fingerprint): Fingerprint => {
  const next = { ...current }
  for (const key of LOCKING_KEYS) next[key] = approved[key]
  return next
}

/** "Chrome 141 · Windows" from the fingerprint, for lists and emails. */
export const deviceSummary = (fingerprint: Fingerprint) => [fingerprint.browser, fingerprint.platform].filter(Boolean).join(' · ') || 'Unknown browser'

/** Device names, requester names and notes follow the app's single-line input standard. */
export function cleanDeviceText(raw: string | null | undefined, max: number, label: string, required = false): string | null {
  const issue = lineIssue(label, raw ?? '', { min: required ? 1 : 0, max })
  if (issue) throw new DomainError('invalid', issue)
  return cleanLine(raw ?? '') || null
}
