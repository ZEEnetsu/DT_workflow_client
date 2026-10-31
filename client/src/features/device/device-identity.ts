import { FINGERPRINT_VALUE_MAX, proofMessage, type Fingerprint, type ProofPurpose } from '../../domain/device-proof'

/**
 * This browser's device identity: a P-256 key pair the browser can't export (kept in IndexedDB) and a
 * fingerprint of the machine. Every check signs a fresh server nonce, so a copied request can't be replayed and a
 * copied fingerprint is useless without the key. Clearing site data or a private window means a new device.
 */

export type DeviceStatus = 'unknown' | 'seen' | 'pending' | 'approved' | 'changed' | 'revoked'
export type LockMode = 'off' | 'watch' | 'enforce'
export interface DeviceState { state: DeviceStatus; mode: LockMode; code?: string; codeExpiresAt?: string }
export interface DeviceProof { publicKey: { kty: string; crv: string; x: string; y: string }; fingerprint: Fingerprint; nonce: string; signature: string }

const DB_NAME = 'dt.device.v1'
const STORE = 'keys'
const KEY_ID = 'device'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, 1)
    open.onupgradeneeded = () => { open.result.createObjectStore(STORE) }
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error ?? new Error('This browser blocks site storage.'))
  })
}

function idb<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then((db) => new Promise<T>((resolve, reject) => {
    const request = run(db.transaction(STORE, mode).objectStore(STORE))
    request.onsuccess = () => { resolve(request.result); db.close() }
    request.onerror = () => { reject(request.error); db.close() }
  }))
}

let keys: Promise<CryptoKeyPair> | null = null

/** The stored key pair, created on first use. Its private half is `extractable: false`: script can sign with it, never read it. */
function deviceKeys(): Promise<CryptoKeyPair> {
  keys ??= (async () => {
    if (!globalThis.crypto?.subtle || typeof indexedDB === 'undefined') throw new Error('This browser can\'t hold a device key. Open the workflow over HTTPS in an up-to-date Chrome or Edge.')
    const stored = await idb<CryptoKeyPair | undefined>('readonly', (store) => store.get(KEY_ID))
    if (stored?.privateKey && stored.publicKey) return stored
    const created = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
    await idb('readwrite', (store) => store.put(created, KEY_ID))
    return created
  })().catch((error) => { keys = null; throw error })
  return keys
}

const clip = (value: unknown) => String(value ?? '').slice(0, FINGERPRINT_VALUE_MAX)

function gpu(): { vendor: string; renderer: string } {
  try {
    const gl = document.createElement('canvas').getContext('webgl') as WebGLRenderingContext | null
    if (!gl) return { vendor: '', renderer: '' }
    const info = gl.getExtension('WEBGL_debug_renderer_info')
    return {
      vendor: String(gl.getParameter(info ? info.UNMASKED_VENDOR_WEBGL : gl.VENDOR) ?? ''),
      renderer: String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? ''),
    }
  } catch {
    return { vendor: '', renderer: '' }
  }
}

/** "Chrome 141", "Edge 141", "Firefox 133", "Safari 18". */
export function browserName(userAgent: string): string {
  const match = /Edg\/(\d+)/.exec(userAgent) ?? /OPR\/(\d+)/.exec(userAgent)
  if (match) return `${match[0].startsWith('Edg') ? 'Edge' : 'Opera'} ${match[1]}`
  const chrome = /Chrome\/(\d+)/.exec(userAgent)
  if (chrome) return `Chrome ${chrome[1]}`
  const firefox = /Firefox\/(\d+)/.exec(userAgent)
  if (firefox) return `Firefox ${firefox[1]}`
  const safari = /Version\/(\d+).*Safari/.exec(userAgent)
  return safari ? `Safari ${safari[1]}` : 'Browser'
}

async function canvasHash(): Promise<string> {
  try {
    const canvas = document.createElement('canvas')
    canvas.width = 220
    canvas.height = 40
    const context = canvas.getContext('2d')
    if (!context) return ''
    context.textBaseline = 'top'
    context.font = '16px Arial'
    context.fillStyle = '#0a21c0'
    context.fillRect(0, 0, 220, 40)
    context.fillStyle = '#f7c948'
    context.fillText('Denso Tech · device ✓', 4, 10)
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canvas.toDataURL()))
    return [...new Uint8Array(digest)].slice(0, 8).map((byte) => byte.toString(16).padStart(2, '0')).join('')
  } catch {
    return ''
  }
}

type NavigatorExtras = Navigator & { deviceMemory?: number; userAgentData?: { platform?: string } }

export async function collectFingerprint(): Promise<Fingerprint> {
  const nav = navigator as NavigatorExtras
  const { vendor, renderer } = gpu()
  return {
    platform: clip(nav.userAgentData?.platform || nav.platform),
    cores: clip(nav.hardwareConcurrency),
    memory: clip(nav.deviceMemory),
    gpuVendor: clip(vendor),
    gpuRenderer: clip(renderer),
    touchPoints: clip(nav.maxTouchPoints ?? 0),
    colorDepth: clip(screen.colorDepth),
    timezone: clip(Intl.DateTimeFormat().resolvedOptions().timeZone),
    screen: clip(`${screen.width}x${screen.height}`),
    pixelRatio: clip(Math.round(devicePixelRatio * 100) / 100),
    languages: clip((nav.languages ?? [nav.language]).join(',')),
    browser: clip(browserName(nav.userAgent)),
    canvas: clip(await canvasHash()),
  }
}

const base64url = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

/** Signs a fresh server nonce for one kind of check. */
export async function deviceProof(purpose: ProofPurpose): Promise<DeviceProof> {
  const [pair, fingerprint, challenge] = await Promise.all([
    deviceKeys(),
    collectFingerprint(),
    fetch('/api/device/challenge', { credentials: 'same-origin', cache: 'no-store' }).then(async (response) => {
      if (!response.ok) throw new Error('Could not reach the server to check this device.')
      return response.json() as Promise<{ nonce: string }>
    }),
  ])
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey)
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, new TextEncoder().encode(proofMessage(purpose, challenge.nonce, fingerprint)))
  return { publicKey: { kty: jwk.kty!, crv: jwk.crv!, x: jwk.x!, y: jwk.y! }, fingerprint, nonce: challenge.nonce, signature: base64url(signature) }
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const result = await response.json().catch(() => null)
  if (!response.ok) throw Object.assign(new Error(result?.error ?? `Device check failed (${response.status}).`), { code: result?.code as string | undefined })
  return result as T
}

/** Whether this browser is an approved device, and the lock mode. */
export const deviceHello = async () => post<DeviceState>('/api/device/hello', await deviceProof('hello'))
/** The request screen: asks the Developer to approve this browser. */
export const requestApproval = async (name: string, note: string) => post<DeviceState>('/api/device/request', { device: await deviceProof('request'), name, note })

let proving: Promise<DeviceState> | null = null
let lastProved = 0
/** The silent check during a session; concurrent callers share one. */
export function proveDevice(): Promise<DeviceState> {
  proving ??= deviceProof('prove').then((proof) => post<DeviceState>('/api/device/prove', proof)).then((state) => { lastProved = Date.now(); return state }).finally(() => { proving = null })
  return proving
}
export const msSinceProved = () => Date.now() - lastProved

/** The proof sent with a sign-in; none when the browser can't make one (the server decides whether that's allowed). */
export const loginProof = () => deviceProof('login').catch(() => undefined)
