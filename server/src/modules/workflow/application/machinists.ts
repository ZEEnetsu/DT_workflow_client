import { isQuickType, OPERATION_TYPES } from './operation-plan.js'
import type { MachinistRecord, WorkflowState } from './state.js'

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
  const list = state.machinists as Partial<MachinistRecord>[] | undefined
  if (!list?.some((person) => !person.code || !Array.isArray(person.skills))) return state
  let last = Math.max(0, ...list.map((person) => number(person.code)))
  const missing = list.filter((person) => !person.code)
    .sort((a, b) => String(a.addedAt ?? '').localeCompare(String(b.addedAt ?? '')) || String(a.id).localeCompare(String(b.id)))
  const codes = new Map(missing.map((person) => [person, format(++last)]))
  const machinists = list.map((person) => ({ ...person, code: person.code || codes.get(person)!, skills: Array.isArray(person.skills) ? person.skills : [] }) as MachinistRecord)
  return { ...state, machinists }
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
