import { OPERATION_TYPES } from './operation-plan.js'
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
