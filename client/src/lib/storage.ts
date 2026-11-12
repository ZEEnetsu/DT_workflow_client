import { createSeedState, numberParts, vendors } from '../data/demo'
import type { AppState, Attachment, AuditEvent, EmailLog, Part, PartKind } from '../domain/types'

const STATE_KEY = 'denso-tech-demo-v1'
const DB_NAME = 'denso-tech-demo-files'
const STORE_NAME = 'attachments'

export function loadState(): AppState {
  try {
    const stored = localStorage.getItem(STATE_KEY)
    if (!stored) return createSeedState()
    const parsed = JSON.parse(stored) as AppState & {
      version: number
      importedFiles: AppState['importedFiles'] | Partial<Record<PartKind, string>>
    }
    if (!Array.isArray(parsed.parts) || !Array.isArray(parsed.audit) || !Array.isArray(parsed.emails)) return createSeedState()
    if (parsed.version === 3) return { ...parsed, machines: parsed.machines ?? createSeedState().machines } as AppState
    if (parsed.version === 2) return upgradeToV3(parsed as unknown as StateV2)
    if (parsed.version !== 1) return createSeedState()

    const seeded = createSeedState()
    const former = parsed.parts as Part[]
    const converted = numberParts('5069', former)
    const migrationAudit: AuditEvent[] = converted.filter((part, index) => part.partNo !== former[index].partNo).map((part) => ({
      id: `migration-${part.id}`, partId: part.id, actor: 'System migration', role: 'System',
      at: new Date().toISOString(), reason: 'Renumbered to machine–assembly–part format.',
      changes: [{ field: 'Part number', before: former.find((old) => old.id === part.id)?.partNo ?? '—', after: part.partNo }],
    }))
    return upgradeToV3({
      version: 2,
      selectedMachineCode: '5069',
      importedFiles: { '5069': parsed.importedFiles as Partial<Record<PartKind, string>> },
      parts: [...converted, ...seeded.parts.filter((part) => part.machineCode !== '5069')],
      audit: [...migrationAudit, ...parsed.audit],
      emails: parsed.emails as EmailLog[],
    })
  } catch {
    return createSeedState()
  }
}

type StateV2 = Omit<AppState, 'version' | 'vendors' | 'machines'> & { version: 2 }

// Version 3 keeps vendors in state (editable emails) and records RFQs per vendor.
function upgradeToV3(state: StateV2): AppState {
  return {
    ...state,
    version: 3,
    machines: createSeedState().machines,
    vendors: vendors.map((vendor) => ({ ...vendor })),
    parts: state.parts.map((part) => {
      const flow = part.ppc.vendor
      if (!flow?.rfqSentAt || flow.rfqSentTo) return part
      return { ...part, ppc: { ...part.ppc, vendor: { ...flow, rfqSentTo: Object.fromEntries(flow.selectedVendorCodes.map((code) => [code, flow.rfqSentAt!])) } } }
    }),
    // Emails recorded before real sending existed were simulations.
    emails: state.emails.map((email) => email.mode ? email : { ...email, mode: 'sample' as const }),
  }
}

export function persistState(state: AppState): void {
  localStorage.setItem(STATE_KEY, JSON.stringify(state))
}

export function clearState(): void {
  localStorage.removeItem(STATE_KEY)
  if (typeof indexedDB !== 'undefined') indexedDB.deleteDatabase(DB_NAME)
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME, { keyPath: 'id' })
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Unable to open local file storage.'))
  })
}

const acceptedNames: Record<Attachment['type'], RegExp> = { PDF: /\.pdf$/i, STEP: /\.(step|stp)$/i, DXF: /\.dxf$/i, IMAGE: /\.(png|jpe?g)$/i }

export function acceptsFile(type: Attachment['type'], file: File): boolean {
  return acceptedNames[type].test(file.name)
}

/** Server address of a stored file; pictures load straight from it so the browser can cache them. */
export function attachmentUrl(attachment: Attachment): string {
  return `/api/attachments/${encodeURIComponent(attachment.id)}`
}

export async function saveAttachment(file: File, type: Attachment['type']): Promise<Attachment> {
  const db = await openDb()
  const id = crypto.randomUUID()
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite')
      transaction.objectStore(STORE_NAME).put({ id, blob: file })
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error ?? new Error('File could not be saved in this browser.'))
      transaction.onabort = () => reject(transaction.error ?? new Error('File storage was interrupted.'))
    })
  } finally {
    db.close()
  }
  return { id, name: file.name, type, attachedAt: new Date().toISOString() }
}

async function getAttachment(id: string): Promise<Blob | undefined> {
  const db = await openDb()
  try {
    return await new Promise<Blob | undefined>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readonly')
      const request = transaction.objectStore(STORE_NAME).get(id)
      request.onsuccess = () => resolve((request.result as { blob?: Blob } | undefined)?.blob)
      request.onerror = () => reject(request.error ?? new Error('File could not be opened.'))
    })
  } finally {
    db.close()
  }
}

async function remoteAttachment(id: string): Promise<Blob> {
  const response = await fetch(`/api/attachments/${encodeURIComponent(id)}`, { credentials: 'same-origin' })
  if (!response.ok) throw new Error('This file is unavailable or your account cannot open it.')
  return response.blob()
}

/** File contents for upload to the mail server; seeded drawings come from the bundled sample PDF. */
export async function attachmentBlob(attachment: Attachment): Promise<Blob> {
  if (attachment.id === 'demo:pdf') {
    const response = await fetch('/demo-drawing.pdf')
    if (!response.ok) throw new Error('The sample drawing could not be loaded.')
    return response.blob()
  }
  const blob = await getAttachment(attachment.id)
  return blob ?? remoteAttachment(attachment.id)
}

export async function attachmentPreviewUrl(attachment: Attachment): Promise<string> {
  if (attachment.id === 'demo:pdf') return '/demo-drawing.pdf'
  if (attachment.type === 'IMAGE') return attachmentUrl(attachment)
  const blob = await getAttachment(attachment.id)
  return URL.createObjectURL(blob ?? await remoteAttachment(attachment.id))
}

export async function openSavedAttachment(attachment: Attachment): Promise<void> {
  saveUrl(await attachmentPreviewUrl(attachment), attachment.name)
}

/** Has the browser save a URL under `name`; a blob URL is released once the download has started. */
export function saveUrl(url: string, name: string) {
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  if (url.startsWith('blob:')) window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export const saveBlob = (blob: Blob, name: string) => saveUrl(URL.createObjectURL(blob), name)
