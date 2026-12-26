import type { AppState, Attachment, Part, PartKind } from '../domain/types'
import { modelCodeOf } from '../domain/orders'
import { attachmentSizeError } from './attachment-upload'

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
/** `poRef` (PO number or send time) names the purchase order when the part has several (partial ordering). */
export async function addArrival(partId: string, revision: number, quantity: number, requestId: string, returnedMaterialQty?: number, poRef?: string): Promise<{ part: Part }> {
  return checked(await fetch(`/api/parts/${encodeURIComponent(partId)}/arrivals`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision, quantity, requestId, ...(returnedMaterialQty !== undefined ? { returnedMaterialQty } : {}), ...(poRef ? { poRef } : {}) }) })).then((response) => response.json())
}
/** A revised due day for one sent purchase order of the part; blank goes back to the agreed day. */
export async function reviseOrderDate(partId: string, revision: number, poRef: string, revisedDate: string, reason: string): Promise<{ part: Part }> {
  return checked(await fetch(`/api/parts/${encodeURIComponent(partId)}/orders/revised-date`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision, poRef, revisedDate, reason }) })).then((response) => response.json())
}
export async function voidArrival(partId: string, lotId: string, revision: number, reason: string): Promise<{ part: Part }> {
  return checked(await fetch(`/api/parts/${encodeURIComponent(partId)}/arrivals/${encodeURIComponent(lotId)}/void`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision, reason }) })).then((response) => response.json())
}
/** PPC asks the Director to cancel a part's chosen vendor or open purchase order. */
export async function requestCancellation(partId: string, reason: string, revision: number) {
  return checked(await fetch(`/api/parts/${encodeURIComponent(partId)}/cancel-request`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason, revision }) })).then((response) => response.json())
}
/** Sends a cancellation email to the vendor again after it failed. */
export async function retryCancellationEmail(dispatchId: string) {
  return checked(await fetch(`/api/cancellations/dispatches/${encodeURIComponent(dispatchId)}/retry`, { method: 'POST', credentials: 'same-origin' })).then((response) => response.json())
}
export async function uploadServerAttachment(partId: string, type: Attachment['type'], file: File, reason: string, revision: number): Promise<{ attachment: Attachment; revision: number }> {
  const sizeError = attachmentSizeError(type, file)
  if (sizeError) throw new Error(sizeError)
  const form = new FormData(); form.append('file', file)
  const query = new URLSearchParams({ type, reason, revision: String(revision) })
  return checked(await fetch(`/api/parts/${encodeURIComponent(partId)}/attachments?${query}`, { method: 'POST', credentials: 'same-origin', body: form })).then((response) => response.json())
}
/** Deletes a part's drawing or CAD file (the Designer can then upload a new one). */
export async function removeServerAttachment(partId: string, type: Attachment['type'], reason: string, revision: number): Promise<{ revision: number }> {
  const query = new URLSearchParams({ type, reason, revision: String(revision) })
  return checked(await fetch(`/api/parts/${encodeURIComponent(partId)}/attachments?${query}`, { method: 'DELETE', credentials: 'same-origin' })).then((response) => response.json())
}
export interface ImportPreview {
  id: string | null
  requiresReason?: boolean
  issues: { row: number; column: string; message: string }[]
  /** `picture` is true when the row carries a preview picture. */
  preview: { row: number; partNo: string; action: 'add' | 'update'; picture?: boolean; changes: { field: string; before: unknown; after: unknown }[] }[]
  summary: { add: number; update: number; unchanged: number; previews?: number }
}
export async function previewImport(machineCode: string, kind: PartKind, file: File): Promise<ImportPreview> {
  const form = new FormData(); form.append('file', file)
  return checked(await fetch(`/api/models/${encodeURIComponent(modelCodeOf(machineCode))}/imports/preview?kind=${kind}`, { method: 'POST', credentials: 'same-origin', body: form })).then((response) => response.json())
}
export async function commitImport(id: string, reason: string) {
  return checked(await fetch(`/api/imports/${encodeURIComponent(id)}/commit`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }) })).then((response) => response.json())
}


export interface AssemblyChoice { code: string; name: string; nextPartNo: string | null }
export interface NewPart {
  kind: PartKind; partNo: string; partName: string; assemblyName: string; priority: 'Urgent' | 'High' | 'Normal'; quantity: number; material: string
  hardening: string; surfaceTreatment: string; drawnBy: string
}
/** The machine's assemblies with their next free part numbers, for the Add part form. */
export async function listAssemblies(machineCode: string): Promise<{ assemblies: AssemblyChoice[]; nextAssemblyCode: string | null }> {
  return checked(await fetch(`/api/models/${encodeURIComponent(modelCodeOf(machineCode))}/assemblies`, { credentials: 'same-origin' })).then((response) => response.json())
}
export async function createPart(machineCode: string, part: NewPart): Promise<{ part: Part }> {
  return checked(await fetch(`/api/models/${encodeURIComponent(modelCodeOf(machineCode))}/parts`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(part) })).then((response) => response.json())
}
export interface PartRemovalOption { code: string; status: string; partRevision: number; blockedReason?: string }
export async function partRemovalOptions(modelCode: string, partId: string): Promise<{ orders: PartRemovalOption[] }> {
  return checked(await fetch(`/api/models/${encodeURIComponent(modelCodeOf(modelCode))}/parts/${encodeURIComponent(partId)}/removal-options`, { credentials: 'same-origin' })).then((response) => response.json())
}
export async function removePartFromOrder(modelCode: string, orderCode: string, part: Part, partRevision: number) {
  return checked(await fetch(`/api/models/${encodeURIComponent(modelCodeOf(modelCode))}/orders/${encodeURIComponent(orderCode)}/parts/${encodeURIComponent(part.id)}`, {
    method: 'DELETE', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: part.revision ?? 0, partRevision }),
  })).then((response) => response.json()) as Promise<{ orderCode: string; partNo: string; removed: true }>
}
