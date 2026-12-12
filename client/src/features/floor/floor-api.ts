import type { PlannedJob, WorkCalendar } from '../ppc/machine-plan-api'

/** Everyone on the floor; `planned` people run a planned machine (CNC, VMC, Milling, Lathe), the rest do quick jobs. */
export interface FloorPerson { id: string; code: string; name: string; planned: boolean }
export interface FloorMachine { id: string; code: string; type: string; status: string; quick: boolean }
export interface FloorView {
  revision: number; asOf: string; calendar: WorkCalendar
  people: FloorPerson[]; machines: FloorMachine[]
  /** Every operation of every part still in production, so each job has its whole route. */
  jobs: PlannedJob[]
  feed: { at: string; who: string; what: string }[]
  holdReasons: string[]; callReasons: string[]
}
/** A recorded action the screen can still undo for a few seconds. */
export interface FloorResult { eventId?: string; undoable?: boolean; view: FloorView }

async function floorRequest<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api/shop-floor${path}`, { method: body ? 'POST' : 'GET', credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  const result = await response.json().catch(() => null)
  if (!response.ok) throw new Error(result?.error ?? `The shop-floor screen could not reach the server (${response.status}).`)
  return result as T
}

export const getFloor = () => floorRequest<FloorView>('')
export type WorkAction = 'Start' | 'Pause' | 'Resume' | 'Record' | 'Finish'
/** Planned work, for the machinist it is assigned to; the job's status guards it. */
export const floorAction = (body: { key: string; machinistId: string; action: WorkAction; expectedStatus: PlannedJob['status']; completedPieces?: number; holdReason?: string }) =>
  floorRequest<FloorResult>('/action', body)
/** Quick jobs: take one, leave it, or mark it done with who did it. */
export const quickAction = (body: { key: string; machinistId: string; action: 'Take' | 'Leave' | 'Done' }) => floorRequest<FloorResult>('/quick', body)
export const undoAction = (eventId: string) => floorRequest<{ view: FloorView }>('/undo', { eventId })
export const callPpc = (body: { machinistId: string; reason: string }) => floorRequest<{ ok: true }>('/call', body)
