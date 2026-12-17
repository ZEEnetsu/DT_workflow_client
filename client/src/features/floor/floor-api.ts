import type { PlannedJob } from '../ppc/machine-plan-api'

/** Everyone who can be picked on the floor: who did a quick job, or who is calling PPC. */
export interface FloorPerson { id: string; code: string; name: string }
/** A physical machine; planned machines (CNC, VMC, Milling, Lathe) carry the machinist PPC set in Machine settings. */
export interface FloorMachine { id: string; code: string; type: string; status: string; quick: boolean; machinistId?: string; machinistName?: string }
export interface FloorView {
  revision: number; asOf: string
  people: FloorPerson[]; machines: FloorMachine[]
  /** Every operation of every part still in production, so each job has its whole route. */
  jobs: PlannedJob[]
  callReasons: string[]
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
export const takeJob = (body: { key: string; machinistId: string; expectedStatus: PlannedJob['status'] }) => floorRequest<FloorResult>('/take', body)
/**
 * The thumbs-up: this operation is done, all its pieces. `machinistId` is the machine's machinist (planned work) or
 * whoever did the quick job; the job's status guards against a screen that is out of date.
 */
export const markDone = (body: { key: string; machinistId: string; expectedStatus: PlannedJob['status'] }) => floorRequest<FloorResult>('/done', body)
export const undoAction = (eventId: string) => floorRequest<{ view: FloorView }>('/undo', { eventId })
export const callPpc = (body: { machinistId: string; reason: string }) => floorRequest<{ ok: true }>('/call', body)
