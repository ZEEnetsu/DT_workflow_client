import type { AttachmentRef, ProjectAssembly } from '../../domain/types'

/** Draft → Active → Completed; the Director can put an Active order On hold and delete any order (Deleted). */
export type ProjectStatus = 'Draft' | 'Active' | 'On hold' | 'Completed' | 'Deleted'
/** A hold or delete by the Director, oldest first; `from` is where a restore returns the order. */
export interface OrderPause { kind: 'hold' | 'delete'; from: Exclude<ProjectStatus, 'Deleted'>; at: string; by: string; reason: string; endedAt?: string; endedBy?: string }
export interface Project {
  projectId?: string; code: string; name: string; status: ProjectStatus; revision: number; codeLocked: boolean
  expectedDeliveryDate?: string; estimatedBudget?: string; createdAt?: string; publishedAt?: string
  /** `kind` is set only for an internal order (built for Denso Tech's own use), which has no client details. */
  client?: { kind?: 'internal'; name: string; company: string; email: string; phone: string; gst: string; address: string }
  /** An order of its model: how many machines it builds and their serial names (1-BPM5069…). */
  modelCode?: string; orderNo?: number; serials?: number[]; machineCount?: number; serialPrefix?: string; machineNames?: string[]
  /** The model's serials are fixed once a machine started building; how many orders the model has. */
  prefixLocked?: boolean; modelOrders?: number
  pauses?: OrderPause[]
}
/** A model with its orders (GET /api/models). */
export interface ModelInfo {
  code: string; name: string; serialPrefix: string; lastSerial: number; nextOrderNo: number; prefixLocked: boolean; parts: number; copiedFrom?: string
  orders: { code: string; orderNo: number; status: Project['status']; company: string; internal?: boolean; machines: number }[]
}
export interface MachineProgress { serial: number; name: string; status: 'Not started' | 'In build' | 'Assembled'; assembled: number; assemblies: number }
export interface MachineImpact {
  from: number; to: number; added: string[]; removed: string[]; blocked?: string
  parts: { partNo: string; partName: string; before: number; after: number; ordered: number; short: number; spare: number }[]
}
export interface ProjectEvent {
  id: string; projectId?: string; machineCode: string; actor: string; at: string; reason: string; changes: { field: string; before: unknown; after: unknown }[]
  /** Set on a vendor cancellation: one event per part, sharing `batchId`. */
  partId?: string; batchId?: string; cancellation?: { id: string; kind: 'PO' | 'Winner' | 'RFQ' }
}
/**
 * The wizard's fields. `code` and `name` are the model's. A new order is of a new model, an existing model,
 * or a copy of another model's parts list (`copyFrom`); `serialPrefix` and `machineCount` set its machines.
 */
export type ModelMode = 'new' | 'existing' | 'copy'
export type ProjectFields = Pick<Project, 'code' | 'name' | 'expectedDeliveryDate' | 'estimatedBudget' | 'client'> & {
  modelMode: ModelMode; serialPrefix: string; machineCount: number; copyFrom: string
}
async function request(path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`/api/projects${path}`, { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  const value = await response.json().catch(() => null)
  if (!response.ok) throw new Error(value?.error ?? `Project request failed (${response.status}).`)
  return value
}
export const listProjects = (): Promise<{ projects: Project[]; history: ProjectEvent[] }> => request('')
/** `reason` explains a confirmed change of the model code. */
export function saveProject(fields: ProjectFields, existing?: Project, confirmed = false, publish = false, reason?: string): Promise<Project> {
  const { modelMode, serialPrefix, machineCount, copyFrom, ...rest } = fields
  // An internal order sends no client details, even ones typed before switching.
  const base = rest.client?.kind === 'internal' ? { ...rest, client: { kind: 'internal' as const, name: '', company: '', email: '', phone: '', gst: '', address: '' } } : rest
  if (existing) return request(`/${existing.code}`, 'PATCH', { ...base, ...(serialPrefix ? { serialPrefix } : {}), revision: existing.revision, confirmCodeChange: confirmed, ...(confirmed && reason ? { reason } : {}) })
  return request('', 'POST', {
    ...base, name: base.name || base.code, publish, machineCount, modelMode: modelMode === 'existing' ? 'existing' : 'new',
    ...(modelMode !== 'existing' && serialPrefix ? { serialPrefix } : {}), ...(modelMode === 'copy' ? { copyFrom } : {}),
  })
}
export const listModels = (): Promise<{ models: ModelInfo[] }> => fetch('/api/models', { credentials: 'same-origin' }).then(async (response) => {
  const value = await response.json().catch(() => null)
  if (!response.ok) throw new Error(value?.error ?? `Model request failed (${response.status}).`)
  return value
})
export type PauseAction = 'hold' | 'resume' | 'delete' | 'restore'
/** Hold and delete carry the Director's reason. */
export const projectAction = (project: Project, action: 'publish' | 'complete' | PauseAction, reason?: string): Promise<Project> =>
  request(`/${encodeURIComponent(project.code)}/${action}`, 'POST', { revision: project.revision, ...(reason ? { reason } : {}) })
/** The hold or delete still open on the order: what its page says it waits for. */
export const openPause = (project: Pick<Project, 'pauses'>, kind: OrderPause['kind']) => [...(project.pauses ?? [])].reverse().find((pause) => pause.kind === kind && !pause.endedAt)
/** The machines an order builds, each with its assembly progress. */
export const projectMachines = (code: string): Promise<{ serialPrefix: string; machines: MachineProgress[] }> => request(`/${encodeURIComponent(code)}/machines`)
/** What building `count` machines would change, before saving. */
export const machineImpact = (code: string, count: number): Promise<MachineImpact> => request(`/${encodeURIComponent(code)}/machines/impact?count=${count}`)
/** An active order's change carries the Director's reason. */
export const changeMachines = (project: Project, count: number, reason?: string): Promise<{ project: Project; impact: MachineImpact }> => request(`/${encodeURIComponent(project.code)}/machines`, 'POST', { count, revision: project.revision, confirm: true, ...(reason ? { reason } : {}) })
/** Piece readiness per assembly of a published project; a Draft has none. */
export const projectAssemblies = (code: string): Promise<{ assemblies: ProjectAssembly[] }> => request(`/${encodeURIComponent(code)}/assemblies`)

/** A part's steps in order, from joining the parts list to every piece OK; the build is per assembly. */
export const JOURNEY_STEPS = ['imported', 'drawing', 'rfq', 'vendor', 'po', 'received', 'quality'] as const
export type JourneyStepKey = (typeof JOURNEY_STEPS)[number]
/**
 * done: reached, `at` says when; now / late: where the part is (late: the vendor is past due, shown only without a
 * plan); issue: a problem holds it (rework, reject, an assembly issue); skip: not on its route; todo: not reached yet.
 */
export type JourneyState = 'done' | 'now' | 'late' | 'issue' | 'skip' | 'todo'
/**
 * `at` is an ISO time, or a YYYY-MM-DD day where only the day was recorded. With a phase plan, `due` is the India
 * day the step is planned by and `delay` the whole days it was reached after it (done) or is past it today (open).
 */
export interface JourneyStep { state: JourneyState; at?: string; note?: string; due?: string; delay?: number }
/** The Director's phase plan: whole days per phase, counted on from when a part joins the parts list. */
export const PLAN_PHASES = ['drawing', 'rfq', 'vendor', 'po', 'received', 'quality', 'assembled'] as const
export type PlanPhase = (typeof PLAN_PHASES)[number]
export type PhasePlan = Record<PlanPhase, number>
export const MAX_PHASE_DAYS = 365
export interface JourneyPart {
  id: string; partNo: string; partName: string; assemblyCode: string; material: string
  /** `quantity` is per machine; `batchQty` covers every machine of the order. */
  quantity: number; batchQty: number
  preview?: AttachmentRef; route: 'Unassigned' | 'Vendor' | 'Direct' | 'In-house'
  /** The current order replaces rejected pieces. */
  reorder: boolean
  steps: Record<JourneyStepKey, JourneyStep>
}
/** An assembly's build across the order's machines: `completed` of `units` built. */
export interface JourneyAssembly { code: string; name: string; parts: number; units: number; completed: number; build: JourneyStep }
export interface BatchPlan { days: PhasePlan; source: 'batch' | 'default' }
export interface PartJourney {
  code: string; name: string; units: number
  /** The plan the batch is measured against (its own, or the default) and the default for new batches. */
  plan?: BatchPlan; defaultDays?: PhasePlan
  /** Days the order spent on hold or deleted; due days moved later by them. */
  pausedDays?: number
  assemblies: JourneyAssembly[]; parts: JourneyPart[]
}
/** Each MFG part's journey through the order, with the time each step was reached. */
export const projectJourney = (code: string): Promise<PartJourney> => request(`/${encodeURIComponent(code)}/journey`)
/** Sets the batch's phase plan; `makeDefault` also makes it the plan new batches start with. */
export const savePhasePlan = (code: string, days: PhasePlan, makeDefault: boolean): Promise<{ plan: BatchPlan; defaultDays?: PhasePlan }> =>
  request(`/${encodeURIComponent(code)}/phase-plan`, 'PUT', { days, makeDefault })
