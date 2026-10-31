import { randomUUID } from 'node:crypto'
import { formatRequestCode, type ProofPurpose } from '../../../shared/domain/device-proof.js'
import { DomainError } from '../../../shared/domain/errors.js'
import { addHours } from '../../../shared/domain/time.js'
import {
  cleanDeviceText, deviceSummary, fingerprintDiff, newRequestCode, REQUEST_HOURS, REQUESTER_NAME_MAX, REQUESTER_NOTE_MAX, withInfoFrom,
  type DeviceRecord, type DeviceStatus,
} from '../domain/device.js'
import type { IdentityEvent } from '../domain/events.js'
import type { SecurityAlert } from '../domain/security-alert-email.js'
import type { SecurityMode } from '../domain/security-settings.js'
import { verifyDeviceProof, type DeviceProofInput, type VerifiedProof } from './device-proof.js'
import type { AuthContext, RequestInfo, ResolvedDeps } from './identity-service.js'

/** At most this many open requests from one IP, and overall, so the Pending list can't be flooded. */
export const PENDING_PER_IP = 5
export const PENDING_TOTAL = 100

/** What the browser is told about itself: never which accounts it holds. */
export interface DeviceState {
  state: 'unknown' | DeviceStatus
  mode: SecurityMode
  /** Pending or changed: the code to read out to the Developer. */
  code?: string
  codeExpiresAt?: string
}

export interface CheckedDevice { proof: VerifiedProof; device: DeviceRecord | null }

/** Device checks from the browser: who it is, asking for approval, and proving itself during a session. */
export class DeviceService {
  constructor(private deps: ResolvedDeps, private mode: () => Promise<SecurityMode>) {}

  challenge() {
    const { nonce, expiresAt } = this.deps.challenges.issue()
    return { nonce, expiresAt: expiresAt.toISOString() }
  }

  /**
   * Verifies a proof and refreshes what the server knows about the device. An approved device whose locking
   * fingerprint changed becomes "changed" and gets a code; it is approved again as soon as it reports the approved
   * fingerprint again or the Developer re-approves it.
   */
  async check(input: DeviceProofInput, purpose: ProofPurpose, request: RequestInfo): Promise<CheckedDevice> {
    const proof = await verifyDeviceProof(input, purpose, this.deps.challenges)
    const device = await this.deps.devices.findByThumbprint(proof.thumbprint)
    if (!device) return { proof, device: null }
    const now = this.deps.clock.now()
    const events: IdentityEvent[] = []
    const alerts: SecurityAlert[] = []
    const seenAs = device.status
    if (device.status === 'approved') {
      if (proof.hash === device.fingerprintHash) device.fingerprint = withInfoFrom(device.fingerprint, proof.fingerprint)
      else {
        const changes = fingerprintDiff(device.fingerprint, proof.fingerprint).filter((change) => change.locking)
        device.status = 'changed'
        device.pendingFingerprint = proof.fingerprint
        await this.giveCode(device, now)
        events.push({ type: 'DeviceChanged', loginId: '', at: now, deviceId: device.id, detail: { name: device.name, changes } })
        alerts.push({
          type: 'fingerprint_changed', at: now, title: `Device changed: ${device.name ?? 'Unnamed device'} (${formatRequestCode(device.requestCode!)})`,
          details: [...changes.map((change) => `${change.label}: ${change.from || '—'} → ${change.to || '—'}`), `IP ${request.ip ?? 'unknown'}`], link: '/developer/devices?tab=changed',
        })
      }
    } else if (device.status === 'changed') {
      if (proof.hash === device.fingerprintHash) {
        // Back to exactly what was approved: nothing left to re-approve.
        Object.assign(device, { status: 'approved', pendingFingerprint: null, requestCode: null, requestExpiresAt: null })
        device.fingerprint = withInfoFrom(device.fingerprint, proof.fingerprint)
      } else {
        device.pendingFingerprint = proof.fingerprint
        if (!device.requestExpiresAt || device.requestExpiresAt <= now) await this.giveCode(device, now)
      }
    } else {
      device.fingerprint = proof.fingerprint
      device.fingerprintHash = proof.hash
    }
    Object.assign(device, { lastSeenAt: now, lastIp: request.ip ?? device.lastIp, userAgent: request.userAgent ?? device.userAgent })
    const { id: _id, thumbprint: _thumbprint, createdAt: _createdAt, ...changes } = device
    // A Developer's approval or revocation made while this check ran wins: the browser just sees the new state.
    if (!(await this.deps.devices.updateIfStatus(device.id, seenAs, changes))) return { proof, device: await this.deps.devices.findById(device.id) }
    await this.deps.events.record(events, request)
    for (const alert of alerts) this.deps.alerts.raise(alert)
    return { proof, device }
  }

  async hello(input: DeviceProofInput, request: RequestInfo): Promise<DeviceState> {
    const { device } = await this.check(input, 'hello', request)
    return this.stateOf(device, await this.mode())
  }

  /** The request screen: name and note go to the Developer's Pending list with a code. */
  async request(input: DeviceProofInput, form: { name: string; note?: string }, request: RequestInfo): Promise<DeviceState> {
    const requesterName = cleanDeviceText(form.name, REQUESTER_NAME_MAX, 'Your name', true)
    const requesterNote = cleanDeviceText(form.note, REQUESTER_NOTE_MAX, 'Note')
    const { proof, device: known } = await this.check(input, 'request', request)
    const mode = await this.mode()
    if (known?.status === 'approved') return this.stateOf(known, mode)
    if (known?.status === 'revoked') throw new DomainError('device_not_approved', 'This device was revoked. Ask the Developer.')
    const now = this.deps.clock.now()
    if (known?.status === 'changed') {
      Object.assign(known, { requesterName, requesterNote })
      await this.deps.devices.save(known)
      return this.stateOf(known, mode)
    }
    const opening = known?.status !== 'pending'
    if (opening && ((await this.deps.devices.countPending(request.ip ?? null)) >= PENDING_PER_IP || (await this.deps.devices.countPending()) >= PENDING_TOTAL)) {
      throw new DomainError('conflict', 'Too many devices are waiting for approval. Ask the Developer to deal with the open requests first.')
    }
    const device: DeviceRecord = known ?? {
      id: (this.deps.newId ?? randomUUID)(), thumbprint: proof.thumbprint, publicKey: proof.publicKey, fingerprint: proof.fingerprint, fingerprintHash: proof.hash,
      pendingFingerprint: null, status: 'pending', name: null, requesterName: null, requesterNote: null, requestCode: null, requestExpiresAt: null,
      firstIp: request.ip ?? null, lastIp: request.ip ?? null, userAgent: request.userAgent ?? null, lastSeenAt: now, lastSignInAt: null, createdAt: now,
      approvedAt: null, approvedBy: null, revokedAt: null, revokedBy: null,
    }
    Object.assign(device, { status: 'pending', requesterName, requesterNote })
    const freshCode = opening || !device.requestExpiresAt || device.requestExpiresAt <= now
    if (freshCode) await this.giveCode(device, now)
    await this.deps.devices.save(device)
    if (freshCode) {
      const code = formatRequestCode(device.requestCode!)
      await this.deps.events.record([{ type: 'DeviceRequested', loginId: '', at: now, deviceId: device.id, detail: { code, requesterName, requesterNote } }], request)
      this.deps.alerts.raise({
        type: 'device_request', at: now, title: `New device request ${code}`,
        details: [`From: ${requesterName}${requesterNote ? ` — ${requesterNote}` : ''}`, deviceSummary(device.fingerprint), `IP ${request.ip ?? 'unknown'}`], link: '/developer/devices?tab=pending',
      })
    }
    return this.stateOf(device, mode)
  }

  /**
   * The silent re-check every few minutes during a session. In Enforce mode a session whose cookie turns up on
   * another device, or whose device lost its approval, ends here.
   */
  async prove(auth: AuthContext, input: DeviceProofInput, request: RequestInfo): Promise<DeviceState> {
    const { proof, device: known } = await this.check(input, 'prove', request)
    const mode = await this.mode()
    const session = await this.deps.sessions.find(auth.sessionId)
    if (!session) throw new DomainError('unauthenticated', 'Sign in first.')
    const now = this.deps.clock.now()
    const end = async (reason: string): Promise<never> => {
      await this.deps.sessions.delete(session.id)
      await this.deps.events.record([{ type: 'SessionEnded', userId: auth.userId, loginId: auth.loginId, at: now, deviceId: known?.id ?? null, detail: { reason } }], request)
      throw new DomainError('unauthenticated', 'Sign in again.')
    }
    const device = known ?? (mode === 'watch' ? await this.recordSeen(proof, auth, request) : null)
    if (mode === 'enforce') {
      if (!device || (session.deviceId && session.deviceId !== device.id)) return end('session used on another device')
      if (device.status !== 'approved' || !(await this.deps.devices.isAssigned(device.id, auth.userId))) return end('device no longer approved for this account')
    }
    if (device && !session.deviceId) await this.deps.devices.recordSighting(device.id, auth.userId, now)
    await this.deps.sessions.update(session.id, { deviceProvedAt: now, deviceId: session.deviceId ?? device?.id ?? null })
    return this.stateOf(device, mode)
  }

  /** A browser with a valid key signed in during Watch mode: it shows up in "Seen in Watch". */
  async recordSeen(proof: VerifiedProof, account: { userId: string; loginId: string }, request: RequestInfo): Promise<DeviceRecord> {
    const now = this.deps.clock.now()
    const device: DeviceRecord = {
      id: (this.deps.newId ?? randomUUID)(), thumbprint: proof.thumbprint, publicKey: proof.publicKey, fingerprint: proof.fingerprint, fingerprintHash: proof.hash,
      pendingFingerprint: null, status: 'seen', name: null, requesterName: null, requesterNote: null, requestCode: null, requestExpiresAt: null,
      firstIp: request.ip ?? null, lastIp: request.ip ?? null, userAgent: request.userAgent ?? null, lastSeenAt: now, lastSignInAt: null, createdAt: now,
      approvedAt: null, approvedBy: null, revokedAt: null, revokedBy: null,
    }
    await this.deps.devices.save(device)
    await this.deps.events.record([{ type: 'DeviceSeen', userId: account.userId, loginId: account.loginId, at: now, deviceId: device.id, detail: { device: deviceSummary(device.fingerprint) } }], request)
    return device
  }

  stateOf(device: DeviceRecord | null, mode: SecurityMode): DeviceState {
    const state: DeviceState = { state: device?.status ?? 'unknown', mode }
    if (device?.requestCode && (device.status === 'pending' || device.status === 'changed')) {
      state.code = formatRequestCode(device.requestCode)
      state.codeExpiresAt = device.requestExpiresAt?.toISOString()
    }
    return state
  }

  private async giveCode(device: DeviceRecord, now: Date) {
    for (let attempt = 0; attempt < 8; attempt++) {
      const code = newRequestCode()
      const holder = await this.deps.devices.findByRequestCode(code)
      if (holder && holder.id !== device.id) continue
      device.requestCode = code
      device.requestExpiresAt = addHours(now, REQUEST_HOURS)
      return
    }
    throw new DomainError('conflict', 'Could not create a request code. Try again.')
  }
}
