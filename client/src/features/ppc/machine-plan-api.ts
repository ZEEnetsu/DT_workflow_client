import type { ShopMachine } from '../../domain/types'

export interface PlannedJob {
  key: string; partId: string; stepId: string; index: number; steps: number
  modelNo: string; modelName: string; orderCode: string; partNo: string; partName: string
  type: string; machineId?: string; machinistId?: string; machinistName?: string
  priority: 'Urgent' | 'High' | 'Normal'; pieces: number; completedPieces: number
  status: 'Queued' | 'Running' | 'Paused' | 'Stopped' | 'Finished'
  estimateMinutes: number; actualMinutes: number; remainingMinutes: number; workedSeconds?: number
  /** Minutes per piece, and the machine's changeover before this job (zero once it runs). */
  unitMinutes?: number; setupMinutes?: number
  /** Worked past the estimate: the remaining time is an allowance, not an estimate. */
  overrun?: boolean
  /** India day machining is due (part journey's Received phase). */
  due?: string
  /** Pieces the operation before has finished that this one can work on now. */
  readyPieces?: number
  blocker?: string; startMinutes?: number; finishMinutes?: number; pipelineMinutes?: number; previousKey?: string
  /** Planned times as dates within the shop's working hours. */
  startAt?: string; finishAt?: string
  /** The drawing's revision number, once above 0. */
  drawingRev?: number
  /** The design's material grade, such as EN8. */
  material?: string
  /** The part's revision: an assignment from the plan is checked against it. */
  partRevision?: number
  /** When this operation joined its physical machine's queue. */
  queuedAt?: string
  /** Working minutes until a piece from the operation before is ready here: 0 when one is ready now. */
  arriveMinutes?: number
  /** A quick job uses a physical machine and starts when a free worker takes it on Job Floor. */
  quick?: boolean
  takenBy?: string; takenByName?: string
  /** Who marked the operation done on the shop floor. */
  doneBy?: string; doneByName?: string
  /** Machinists who worked this operation so far, in order: the machine's machinist can change mid-job. */
  workedBy?: string[]
  /** Why the work is on hold (from the shop floor), and since when. */
  holdReason?: string; heldAt?: string
  /** The part's drawing, for the page viewer. */
  drawingId?: string
}
/** Shop working hours in India time; days 0 (Sunday) to 6. */
export interface WorkCalendar { start: string; end: string; days: number[] }
export interface MachineSummary {
  id: string; code: string; type: string; status: ShopMachine['status']; jobCount: number
  /** Who runs the machine now (Machine settings); absent on quick machines and machines without one. */
  machinistId?: string; machinistName?: string
  workedMinutes: number; remainingMinutes: number; idleMinutes: number; queueClearMinutes?: number; current?: string; incomplete: boolean
  setupMinutes?: number; queueClearAt?: string
  /** Changes with this machine's queue; a move is checked against it. */
  queueToken?: string
  /** PPC's saved sequence on this machine, while it still orders open work. */
  sequence?: { by: string; at: string }
}
export interface MachinePlanView {
  revision: number; asOf?: string; calendar?: WorkCalendar; machines: MachineSummary[]; shopMachines: ShopMachine[]; jobs: PlannedJob[]
  machinistLoad: { id: string; code: string; name: string; jobs: number }[]; issue?: string
}

export async function machineRequest<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  const result = await response.json().catch(() => null)
  if (!response.ok) throw new Error(result?.error ?? `Machine planning request failed (${response.status}).`)
  return result as T
}
export const getMachinePlan = () => machineRequest<MachinePlanView>('/machine-plan')
/** One operation as the sheet saves it: its machine's machinist runs it, so none is chosen here. */
export interface OperationSheetStep { id?: string; type: string; hoursPerPiece: string; machineId: string | null }
/** Each part's revision guards its route and assignments; `reinspect` confirms a reviewed withdrawal of Quality's lot. */
export const saveOperationSheet = (body: { parts: { partId: string; partRevision: number; steps: OperationSheetStep[]; reinspect?: { qualityRevision: number } }[] }) =>
  machineRequest<{ parts: unknown[]; plan: MachinePlanView }>('/operation-sheet/save', 'POST', body)
/** `token` is the machine's queueToken the move was planned on. */
export const previewMachineMove = (body: { token: string; key: string; before: string | null }) => machineRequest<{ before: MachinePlanView; after: MachinePlanView }>('/machine-plan/preview', 'POST', body)
export const saveMachineMove = (body: { token: string; key: string; before: string | null }) => machineRequest<MachinePlanView>('/machine-plan/move', 'POST', body)
export const saveWorkCalendar = (body: WorkCalendar) => machineRequest<MachinePlanView>('/machine-plan/calendar', 'PUT', body)
export const previewSequenceReset = (body: { machineId: string; token: string }) => machineRequest<{ before: MachinePlanView; after: MachinePlanView }>('/machine-plan/reset/preview', 'POST', body)
export const resetSequence = (body: { machineId: string; token: string }) => machineRequest<MachinePlanView>('/machine-plan/reset', 'POST', body)
/** PPC stepping in for the machinist in an emergency: the job's status guards it, and the reason goes in the part history. */
export const overrideWork = (body: { key: string; action: 'Start' | 'Stop'; expectedStatus: PlannedJob['status']; completedPieces?: number; reason?: string }) => machineRequest<MachinePlanView>('/machine-plan/override', 'POST', body)
/** One operation's physical machine, checked against the part revision the planner saw. */
export const assignOperation = (body: { key: string; partRevision: number; machineId: string | null }) => machineRequest<MachinePlanView>('/machine-plan/assign', 'POST', body)
/** PPC's Machine settings: who runs the machine, its setup time and availability. The machine's revision guards it. */
export const saveMachineSettings = (id: string, body: { revision: number; machinistId: string | null; setupMinutes: number; status: ShopMachine['status'] }) =>
  machineRequest<MachinePlanView>(`/machine-plan/machines/${encodeURIComponent(id)}/settings`, 'PUT', body)
