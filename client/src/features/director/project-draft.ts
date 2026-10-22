import type { Project, ProjectFields } from './api'

const prefix = 'denso-director-progress:v2:'
const lifetime = 24 * 60 * 60 * 1000
type Draft = { fields: ProjectFields; step: number; savedAt: number }
type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>

function browserStorage(): DraftStorage | undefined {
  try { return typeof window === 'undefined' ? undefined : window.sessionStorage } catch { return undefined }
}

export const projectDraftKey = (userId: string, project?: Project) =>
  `${prefix}${encodeURIComponent(userId)}:${project ? `${encodeURIComponent(project.projectId ?? project.code)}:${project.revision}` : 'new'}`

/** Tab-local progress only. A different account or server revision never inherits a draft. */
export function readProjectDraft(key: string, storage = browserStorage(), now = Date.now()): Draft | undefined {
  try {
    const raw = storage?.getItem(key)
    if (!raw) return undefined
    const draft = raw.length <= 16000 ? JSON.parse(raw) : null
    const fields = draft?.fields
    const strings = [fields?.code, fields?.name, fields?.expectedDeliveryDate, fields?.estimatedBudget,
      ...['name', 'company', 'email', 'phone', 'gst', 'address'].map((field) => fields?.client?.[field])]
    if (!draft || !Number.isFinite(draft.savedAt) || now - draft.savedAt > lifetime || draft.savedAt > now + 60000 ||
      !Number.isInteger(draft.step) || draft.step < 0 || draft.step > 2 || strings.some((value) => typeof value !== 'string' || value.length > 2000)) {
      storage?.removeItem(key)
      return undefined
    }
    // Reconstruct allowed fields instead of trusting browser-held metadata.
    const count = Number(fields.machineCount)
    return { step: draft.step, savedAt: draft.savedAt, fields: {
      code: fields.code, name: fields.name, expectedDeliveryDate: fields.expectedDeliveryDate, estimatedBudget: fields.estimatedBudget,
      client: { ...(fields.client.kind === 'internal' ? { kind: 'internal' as const } : {}), name: fields.client.name, company: fields.client.company, email: fields.client.email,
        phone: fields.client.phone, gst: fields.client.gst, address: fields.client.address },
      modelMode: ['new', 'existing', 'copy'].includes(fields.modelMode) ? fields.modelMode : 'new',
      serialPrefix: typeof fields.serialPrefix === 'string' ? fields.serialPrefix.slice(0, 6) : '',
      machineCount: Number.isInteger(count) && count >= 1 && count <= 99 ? count : 1,
      copyFrom: typeof fields.copyFrom === 'string' ? fields.copyFrom.slice(0, 4) : '',
    } }
  } catch { return undefined }
}

export function writeProjectDraft(key: string, fields: ProjectFields, step: number, storage = browserStorage()): boolean {
  try {
    if (!storage) return false
    storage.setItem(key, JSON.stringify({ fields, step, savedAt: Date.now() }))
    return true
  } catch { return false }
}

export function clearProjectDraft(key: string, storage = browserStorage()) {
  try { storage?.removeItem(key) } catch { /* Storage can be disabled by the browser. */ }
}

export function clearDirectorDrafts(userId: string, storage = browserStorage()) {
  try {
    const userPrefix = `${prefix}${encodeURIComponent(userId)}:`
    for (let index = (storage?.length ?? 0) - 1; index >= 0; index--) {
      const key = storage?.key(index)
      if (key?.startsWith(userPrefix)) storage?.removeItem(key)
    }
  } catch { /* Signing out must still work when browser storage is unavailable. */ }
}
