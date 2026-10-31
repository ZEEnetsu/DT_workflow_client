import { webcrypto } from 'node:crypto'
import { proofMessage, type Fingerprint, type ProofPurpose } from '../../src/shared/domain/device-proof.js'
import type { IdentityService } from '../../src/modules/identity/application/identity-service.js'

/** An office PC's browser: Windows, 8 cores, Intel graphics. Tests change single fields to simulate another machine. */
export const OFFICE_PC: Fingerprint = {
  platform: 'Windows', cores: '8', memory: '8', gpuVendor: 'Google Inc. (Intel)', gpuRenderer: 'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11)',
  touchPoints: '0', colorDepth: '24', timezone: 'Asia/Calcutta', screen: '1920x1080', pixelRatio: '1', languages: 'en-IN,en', browser: 'Chrome 141', canvas: 'a1b2c3',
}

/** A browser holding a non-exportable P-256 key, the way the client stores it, signing device proofs. */
export class TestBrowser {
  fingerprint: Fingerprint
  private constructor(private keys: webcrypto.CryptoKeyPair, private jwk: webcrypto.JsonWebKey, fingerprint: Fingerprint) {
    this.fingerprint = { ...fingerprint }
  }

  static async create(fingerprint: Partial<Fingerprint> = {}) {
    const keys = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
    const jwk = await webcrypto.subtle.exportKey('jwk', keys.publicKey)
    return new TestBrowser(keys, jwk, { ...OFFICE_PC, ...fingerprint })
  }

  get publicKey() {
    return { kty: this.jwk.kty!, crv: this.jwk.crv!, x: this.jwk.x!, y: this.jwk.y! }
  }

  async sign(purpose: ProofPurpose, nonce: string) {
    const signature = await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, this.keys.privateKey, new TextEncoder().encode(proofMessage(purpose, nonce, this.fingerprint)))
    return { publicKey: this.publicKey, fingerprint: { ...this.fingerprint }, nonce, signature: Buffer.from(signature).toString('base64url') }
  }

  /** A proof against the service directly (unit tests). */
  async proof(identity: IdentityService, purpose: ProofPurpose) {
    return this.sign(purpose, identity.devices.challenge().nonce)
  }
}
