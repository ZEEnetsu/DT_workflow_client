import type { AppState, Attachment, Part, PartKind, Vendor } from '../domain/types'

async function checked(response: Response) {
  if (response.ok) return response
  const body = await response.json().catch(() => null)
  throw new Error(body?.error ?? `Request failed (${response.status}).`)
}
export async function workflowState(): Promise<AppState> {
  return checked(await fetch('/api/workspace', { credentials: 'same-origin' })).then((response) => response.json())
}
export async function saveServerParts(sheet: 'Designer' | 'PPC' | 'Quotation', parts: Part[], reason: string) {
  return checked(await fetch('/api/parts/batch', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sheet, parts, reason }) })).then((response) => response.json())
}
export async function uploadServerAttachment(partId: string, type: Attachment['type'], file: File, reason: string, revision: number): Promise<{ attachment: Attachment; revision: number }> {
  const form = new FormData(); form.append('file', file)
  const query = new URLSearchParams({ type, reason, revision: String(revision) })
  return checked(await fetch(`/api/parts/${encodeURIComponent(partId)}/attachments?${query}`, { method: 'POST', credentials: 'same-origin', body: form })).then((response) => response.json())
}
export async function updateServerVendor(code: string, email: string, phone: string, reason: string): Promise<Vendor> {
  return checked(await fetch(`/api/vendors/${encodeURIComponent(code)}`, { method: 'PATCH', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, phone, reason }) })).then((response) => response.json())
}
export interface ImportPreview {
  id: string | null
  issues: { row: number; column: string; message: string }[]
  /** `picture` is true when the row carries a preview picture. */
  preview: { row: number; partNo: string; action: 'add' | 'update'; picture?: boolean; changes: { field: string; before: unknown; after: unknown }[] }[]
  summary: { add: number; update: number; unchanged: number; previews?: number }
}
export async function previewImport(machineCode: string, kind: PartKind, file: File): Promise<ImportPreview> {
  const form = new FormData(); form.append('file', file)
  return checked(await fetch(`/api/machines/${encodeURIComponent(machineCode)}/imports/preview?kind=${kind}`, { method: 'POST', credentials: 'same-origin', body: form })).then((response) => response.json())
}
export async function commitImport(id: string, reason: string) {
  return checked(await fetch(`/api/imports/${encodeURIComponent(id)}/commit`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }) })).then((response) => response.json())
}

export async function previewLegacyMigration(form: FormData): Promise<{ id: string | null; issues: string[]; summary: { parts: number; files: number; vendors: number; legacyEvents: number } }> {
  return checked(await fetch('/api/setup/migration/preview', { method: 'POST', credentials: 'same-origin', body: form })).then((response) => response.json())
}
export async function commitLegacyMigration(id: string, reason: string) {
  return checked(await fetch(`/api/setup/migration/${encodeURIComponent(id)}/commit`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }) })).then((response) => response.json())
}
