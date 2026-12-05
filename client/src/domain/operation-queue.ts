import { queueKey, type QueueEntry } from './operation-queue-rules'
import { operationTotals } from './operations'
import type { AppState, Machinist, OperationStep, Part } from './types'

/** Where a planned operation stands; a machinist who needs a look comes first. */
export type PlanStatus = 'Check machinist' | 'Unassigned' | 'Material pending' | 'Ready'
export const PLAN_STATUSES: readonly PlanStatus[] = ['Unassigned', 'Material pending', 'Ready', 'Check machinist']
export type MachineType = Exclude<OperationStep['type'], ''>

/** One row of the machinist plan: an operation of a part, numbered across the whole batch. */
export interface PlanRow extends QueueEntry {
  stepId: string
  part: Part
  type: MachineType
  hoursPerPiece: string
  /** The part's operation count, for "Op 2 of 4". */
  steps: number
  /** Pieces for the batch: the part's quantity times the order's machines. */
  pieces: number
  /** 1-based place in the batch's list. */
  position: number
  machinistId?: string
  machinist?: Machinist
  /** Why the chosen machinist needs a look: no longer in the directory, or without this machine. */
  check?: string
  status: PlanStatus
}

/** Active machinists who can run this machine, by name. */
export const skilledFor = (machinists: readonly Machinist[] | undefined, type: string) =>
  (machinists ?? []).filter((person) => !person.removedAt && person.skills.includes(type as Machinist['skills'][number])).sort((a, b) => a.name.localeCompare(b.name))

const checkOf = (machinistId: string | undefined, machinist: Machinist | undefined, type: string) => {
  if (!machinistId) return undefined
  if (!machinist) return 'Not in the directory'
  if (machinist.removedAt) return 'Deleted from the directory'
  if (!machinist.skills.includes(type as Machinist['skills'][number])) return `No ${type} skill`
  return undefined
}

/** The batch's machinist plan as rows, in order. Items whose part or operation is gone are left out until the next sync. */
export function planRows(state: Pick<AppState, 'parts' | 'machinists' | 'operationQueues'>, code: string): PlanRow[] {
  const parts = new Map(state.parts.map((part) => [part.id, part]))
  const people = new Map((state.machinists ?? []).map((person) => [person.id, person]))
  const rows: PlanRow[] = []
  for (const item of state.operationQueues?.[code]?.items ?? []) {
    const part = parts.get(item.partId)
    const steps = part?.ppc.operations ?? []
    const index = steps.findIndex((step) => step.id === item.stepId)
    if (!part || index < 0 || !steps[index].type) continue
    const type = steps[index].type as MachineType
    const machinist = item.machinistId ? people.get(item.machinistId) : undefined
    const check = checkOf(item.machinistId, machinist, type)
    const status: PlanStatus = check ? 'Check machinist' : !item.machinistId ? 'Unassigned' : part.ppc.material?.status === 'Received' ? 'Ready' : 'Material pending'
    rows.push({
      key: queueKey(item.partId, item.stepId), partId: item.partId, index, ...(item.pin ? { pin: item.pin } : {}),
      stepId: item.stepId, part, type, hoursPerPiece: steps[index].hoursPerPiece, steps: steps.length, pieces: operationTotals(part).pieces,
      position: rows.length + 1, ...(item.machinistId ? { machinistId: item.machinistId } : {}), ...(machinist ? { machinist } : {}), ...(check ? { check } : {}), status,
    })
  }
  return rows
}

/** Operations each machinist holds in this list. */
export function loadByMachinist(rows: readonly PlanRow[]) {
  const load = new Map<string, number>()
  for (const row of rows) if (row.machinistId) load.set(row.machinistId, (load.get(row.machinistId) ?? 0) + 1)
  return load
}

/** Every planned operation a machinist holds, across the batches PPC can see. */
export function plannedFor(state: Pick<AppState, 'operationQueues'>, machinistId: string) {
  return Object.values(state.operationQueues ?? {}).reduce((sum, queue) => sum + queue.items.filter((item) => item.machinistId === machinistId).length, 0)
}

/** "DT-5069-002 · Op 2 · Lathe" */
export const rowLabel = (row: Pick<PlanRow, 'part' | 'index' | 'type'>) => `${row.part.partNo} · Op ${row.index + 1} · ${row.type}`
