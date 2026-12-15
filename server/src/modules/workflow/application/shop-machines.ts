import { randomUUID } from 'node:crypto'
import type pg from 'pg'
import type { AuthContext } from '../../identity/application/identity-service.js'
import { machinePlan } from './machine-plan.js'
import { isQuickType } from './operation-plan.js'
import type { ShopMachineRecord, WorkflowState } from './state.js'

/** One physical machine as the Director's machine directory shows it: no part data, only its own details and load. */
export interface ShopMachineEntry {
  id: string; code: string; type: ShopMachineRecord['type']; status: ShopMachineRecord['status']; setupMinutes: number; revision: number
  /** Quick machines (Surface grinder, Drilling, Welding, Tapping) have no fixed machinist. */
  quick: boolean
  /** Who runs it now (PPC's Machine settings); `removed` when that person was deleted from the directory. */
  machinist?: { id: string; code: string; name: string; removed?: boolean }
  /** Operations routed to it and not finished. */
  openOperations: number
  createdAt: string; createdBy: string; updatedAt?: string; updatedBy?: string
}

export function shopMachineList(state: WorkflowState): { machines: ShopMachineEntry[] } {
  const plan = machinePlan(state)
  const open = new Map(plan.machines.map((machine) => [machine.id, machine.jobCount]))
  const people = new Map((state.machinists ?? []).map((person) => [person.id, person]))
  const machines = (state.shopMachines ?? []).map((machine): ShopMachineEntry => {
    const person = machine.machinistId && !isQuickType(machine.type) ? people.get(machine.machinistId) : undefined
    return { id: machine.id, code: machine.code, type: machine.type, status: machine.status, setupMinutes: machine.setupMinutes ?? 0, revision: machine.revision,
      quick: isQuickType(machine.type), ...(person ? { machinist: { id: person.id, code: person.code, name: person.name, ...(person.removedAt ? { removed: true } : {}) } } : {}),
      openOperations: open.get(machine.id) ?? 0, createdAt: machine.createdAt, createdBy: machine.createdBy,
      ...(machine.updatedAt ? { updatedAt: machine.updatedAt, updatedBy: machine.updatedBy } : {}) }
  })
  return { machines }
}

/** A machine's change in the workflow history (no part), with the role that made it. */
export async function recordMachineChange(client: pg.PoolClient, state: WorkflowState, auth: AuthContext, role: 'Director' | 'PPC', machine: ShopMachineRecord, reason: string, changes: { field: string; before: unknown; after: unknown }[]) {
  const event = { id: randomUUID(), partId: null, shopMachineId: machine.id, actor: auth.displayName, actorId: auth.userId, role, at: new Date().toISOString(), reason, changes }
  await client.query('insert into workflow_events(id, part_id, actor_id, actor_name, role, reason, changes, created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, null, auth.userId, auth.displayName, role, reason, JSON.stringify(changes), event.at])
  return [event, ...state.audit]
}
