import type { Attachment, Part, PendingRevision, RevisionStage } from '../domain/types'

export type RevisionOutcome = 'record' | 'reorder'
export interface RevisionFiles { drawing: Attachment; step?: Attachment; dxf?: Attachment }
/** One open order of the model: where the part is there and what the Director may choose. */
export interface RevisionOrder {
  orderCode: string; label: string; orderStatus: string; partRevision: number; stage?: RevisionStage
  /** e.g. "4 pcs · Apex · PO-26-00012". */
  detail: string
  /** Needs a choice; the others take the new drawing by themselves. */
  choice: boolean
  /** Why Reorder is not available here. */
  reorderBlocked?: string
  quantity: number
  /** Vendors still working to the current drawing. */
  openWith: { kind: 'ORDER' | 'RFQ'; vendorName: string; poNumber?: string }[]
  /** CAD files the vendor was sent and this request does not replace. */
  cadMissing: ('STEP' | 'DXF')[]
}
export interface RevisionRequest extends PendingRevision {
  id: string; designId: string; modelCode: string; modelName: string; partNo: string; partName: string
  status: 'Pending' | 'Approved' | 'Rejected' | 'Withdrawn'
  decidedAt?: string; decidedBy?: string; decisionReason?: string
  /** Why it can only be rejected now. */
  blocked?: string
  preview?: Attachment
  current: RevisionFiles; files: RevisionFiles
  /** The files of a rejected or withdrawn request are deleted. */
  filesKept: boolean
  orders?: RevisionOrder[]
  outcomes?: { orderCode: string; stage?: RevisionStage; outcome: RevisionOutcome | 'auto'; emails?: { dispatchId: string; kind: 'CANCEL' | 'WITHDRAW' | 'REVISION'; vendorName: string }[] }[]
}
export interface RevisionList { pending: RevisionRequest[]; decided: RevisionRequest[]; emails: Record<string, { status: string; error?: string }> }
export interface RevisionDecision { orderCode: string; partRevision: number; outcome: RevisionOutcome; emailVendors: boolean; note?: string }
export interface RevisionEmail { orderCode: string; kind: 'CANCEL' | 'WITHDRAW' | 'REVISION'; vendorName: string; to: string; poNumber?: string; subject: string; html: string }

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, { credentials: 'same-origin', ...init })
  const value = await response.json().catch(() => null)
  if (!response.ok) throw new Error(value?.error ?? `Request failed (${response.status}).`)
  return value as T
}
const post = <T>(path: string, body: unknown) => request<T>(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const path = (id: string) => `/revisions/${encodeURIComponent(id)}`

/** The Designer's request; nothing changes until the Director approves it. */
export function requestRevision(part: Pick<Part, 'id' | 'revision'>, files: { drawing: File; step?: File; dxf?: File }, reason: string) {
  const form = new FormData()
  form.append('revision', String(part.revision ?? 0))
  form.append('reason', reason)
  form.append('drawing', files.drawing)
  if (files.step) form.append('step', files.step)
  if (files.dxf) form.append('dxf', files.dxf)
  return request<{ pendingRevision: PendingRevision & { id: string } }>(`/parts/${encodeURIComponent(part.id)}/revisions`, { method: 'POST', body: form })
}
export const withdrawRevision = (id: string) => post<{ id: string }>(`${path(id)}/withdraw`, {})

export const listRevisions = () => request<RevisionList>('/revisions')
export const pendingRevisionCount = () => request<{ pending: number }>('/revisions/count').then((result) => result.pending)
/** The exact emails the vendors would get for these choices. */
export const previewRevision = (id: string, decisions: RevisionDecision[]) => post<{ emails: RevisionEmail[] }>(`${path(id)}/preview`, { decisions })
export const approveRevision = (id: string, decisions: RevisionDecision[]) => post<{ id: string; status: string; emails: { dispatchId: string; status: string; error?: string }[] }>(`${path(id)}/approve`, { decisions })
export const rejectRevision = (id: string, reason: string) => post<{ id: string }>(`${path(id)}/reject`, { reason })
