import { isQuickType, OPERATION_TYPES } from './operation-plan.js'
import type { EmployeeRecord, MachinistRecord, WorkflowState } from './state.js'

export const MACHINIST_SKILLS = OPERATION_TYPES

const number = (code: unknown) => { const match = /^MCH-(\d+)$/.exec(String(code ?? '')); return match ? Number(match[1]) : 0 }
const format = (value: number) => `MCH-${String(value).padStart(3, '0')}`

/** The next machinist ID: one past the largest ever given, deleted machinists included, so none is reused. */
export const nextMachinistCode = (machinists: readonly Partial<MachinistRecord>[]) => format(Math.max(0, ...machinists.map((person) => number(person.code))) + 1)

/** Skills de-duplicated, in the listed order. */
export const orderedSkills = (skills: readonly string[]) => MACHINIST_SKILLS.filter((skill) => skills.includes(skill))

/**
 * Gives machinists saved before IDs and skills existed an ID (in the order they were added) and an empty skill list.
 * Deterministic and returns the same state when nothing changes, so it can run on every read.
 */
export function normalizeMachinists(state: WorkflowState): WorkflowState {
  return projectDirectory(codeLegacy(state))
}

/** Older entries from before IDs and skills existed get an MCH ID (in the order they were added) and an empty skill list. */
function codeLegacy(state: WorkflowState): WorkflowState {
  const list = state.machinists as Partial<MachinistRecord>[] | undefined
  if (!list?.some((person) => !person.code || !Array.isArray(person.skills))) return state
  let last = Math.max(0, ...list.map((person) => number(person.code)))
  const missing = list.filter((person) => !person.code)
    .sort((a, b) => String(a.addedAt ?? '').localeCompare(String(b.addedAt ?? '')) || String(a.id).localeCompare(String(b.id)))
  const codes = new Map(missing.map((person) => [person, format(++last)]))
  const machinists = list.map((person) => ({ ...person, code: person.code || codes.get(person)!, skills: Array.isArray(person.skills) ? person.skills : [] }) as MachinistRecord)
  return { ...state, machinists }
}

/** The same fields and values, whatever their order. */
function sameFields(a: object, b: object) {
  const fields = (value: object) => Object.entries(value).filter(([, item]) => item !== undefined)
  const left = fields(a), right = new Map(fields(b))
  return left.length === right.size && left.every(([key, item]) => right.has(key) && JSON.stringify(item) === JSON.stringify(right.get(key)))
}

/** Why a directory machinist is not offered now, if they aren't. */
function inactiveOf(person: EmployeeRecord): MachinistRecord['inactive'] {
  return person.removedAt ? 'Deleted' : person.status === 'On hold' ? 'On hold' : person.role !== 'machinist' ? 'Not a machinist' : undefined
}

/**
 * Machinists come from the employee directory: every employee with the role Machinist has an entry (its id is the
 * employee's, unless the Director moved an older entry into the directory, which keeps the older id). A directory
 * entry takes its ID (EMP Id), name and contacts from the record; it stops being offered (`removedAt`, `inactive`)
 * while the record is deleted or on hold or the role is no longer Machinist, and keeps its skills for a return.
 * Deterministic and returns the same state when nothing changes, so it can run on every read.
 */
function projectDirectory(state: WorkflowState): WorkflowState {
  const employees = state.employees ?? []
  const list = state.machinists ?? []
  if (!employees.length && !list.some((entry) => entry.employeeRef)) return state
  const byId = new Map(employees.map((person) => [person.id, person]))
  let changed = false
  const machinists = list.map((entry) => {
    const person = entry.employeeRef ? byId.get(entry.employeeRef) : undefined
    if (!person) return entry
    const inactive = inactiveOf(person)
    const { phone: _phone, email: _email, inactive: _inactive, removedAt: _removedAt, removedBy: _removedBy, accountLoginId: _login, employeeId: _typed, restoredAt: _restoredAt, restoredBy: _restoredBy, ...kept } = entry
    // An entry already inactive for the same reason keeps its time; otherwise the record says when.
    const since = entry.inactive === inactive && entry.removedAt ? { at: entry.removedAt, by: entry.removedBy ?? '' }
      : inactive === 'Deleted' ? { at: person.removedAt!, by: person.removedBy ?? '' }
        : inactive === 'On hold' ? { at: person.heldAt ?? person.updatedAt ?? person.addedAt, by: person.heldBy ?? '' }
          : { at: person.updatedAt ?? person.addedAt, by: person.updatedBy ?? person.addedBy }
    const next: MachinistRecord = {
      ...kept, code: person.empId, name: person.name,
      ...(person.phone ? { phone: person.phone } : {}), ...(person.email ? { email: person.email } : {}),
      ...(inactive ? { inactive, removedAt: since.at, removedBy: since.by } : {}),
    }
    if (sameFields(next, entry)) return entry
    changed = true
    return next
  })
  const referenced = new Set(machinists.map((entry) => entry.employeeRef).filter(Boolean))
  for (const person of employees) {
    if (person.role !== 'machinist' || referenced.has(person.id)) continue
    const inactive = inactiveOf(person)
    machinists.push({
      id: person.id, employeeRef: person.id, code: person.empId, name: person.name, skills: [],
      ...(person.phone ? { phone: person.phone } : {}), ...(person.email ? { email: person.email } : {}),
      addedAt: person.addedAt, addedBy: person.addedBy, revision: 0,
      ...(inactive ? { inactive, removedAt: person.removedAt ?? person.heldAt ?? person.addedAt, removedBy: person.removedBy ?? person.heldBy ?? '' } : {}),
    })
    changed = true
  }
  return changed ? { ...state, machinists } : state
}

/** Entries from PPC's older list that are still in use and not yet moved into the directory. */
export const legacyMachinists = (state: WorkflowState) => (state.machinists ?? []).filter((entry) => !entry.employeeRef && !entry.removedAt)

/** Whether a machinist runs, or has run, any machine work: it then keeps its own entry. */
export function hasMachineWork(state: WorkflowState, machinistId: string) {
  return (state.shopMachines ?? []).some((machine) => machine.machinistId === machinistId)
    || Object.values(state.machineJobs ?? {}).some((job) => job.machinistId === machinistId || job.takenBy === machinistId || (job.workedBy ?? []).includes(machinistId))
}

/**
 * Machinists once were chosen per operation; now each planned machine has one. A machine never given one (`machinistId`
 * undefined) takes the person its older open operations named: the one on its running or paused job, else the one
 * named most often (then the earliest in the directory). Only an active machinist with the machine's skill is taken.
 * Deterministic and returns the same state when nothing changes, so it can run on every read.
 */
export function normalizeMachineCrew(state: WorkflowState): WorkflowState {
  const machines = state.shopMachines
  if (!machines?.some((machine) => machine.machinistId === undefined && !isQuickType(machine.type))) return state
  const people = state.machinists ?? []
  const queued = new Map<string, string>()
  for (const queue of Object.values(state.operationQueues ?? {}))
    for (const item of queue.items) if (item.machinistId) queued.set(`${item.partId}/${item.stepId}`, item.machinistId)
  let changed = false
  const next = machines.map((machine) => {
    if (machine.machinistId !== undefined || isQuickType(machine.type)) return machine
    const fits = (id: string) => people.some((person) => person.id === id && !person.removedAt && person.skills.includes(machine.type))
    const open = Object.entries(state.machineJobs ?? {}).filter(([, work]) => work.machineId === machine.id && work.status !== 'Finished')
      .map(([key, work]) => ({ status: work.status, person: work.machinistId ?? queued.get(key) })).filter((item): item is { status: typeof item.status; person: string } => !!item.person && fits(item.person))
    const active = open.find((item) => item.status === 'Running' || item.status === 'Paused')?.person
    const counts = new Map<string, number>()
    for (const item of open) counts.set(item.person, (counts.get(item.person) ?? 0) + 1)
    const rank = (id: string) => people.findIndex((person) => person.id === id)
    const common = [...counts.entries()].sort((a, b) => b[1] - a[1] || rank(a[0]) - rank(b[0]))[0]?.[0]
    const chosen = active ?? common
    if (!chosen) return machine
    changed = true
    return { ...machine, machinistId: chosen }
  })
  return changed ? { ...state, shopMachines: next } : state
}
