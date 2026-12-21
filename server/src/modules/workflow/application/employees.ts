import { fullName, isEmployeeRole, matchRole, splitName, type NameParts } from '../../../shared/domain/employee-rules.js'
import type { EmployeeRecord, WorkflowState } from './state.js'

/**
 * Gives records saved before name parts and the fixed role list existed their parts (first word, last word, the
 * words between) and a listed role where the typed one means one; a role that matches none is kept as
 * `legacyRole` until the Director picks one. `name` is always the full name made from the parts.
 * Deterministic and returns the same state when nothing changes, so it can run on every read.
 */
export function normalizeEmployees(state: WorkflowState): WorkflowState {
  const list = state.employees
  if (!list?.length) return state
  let changed = false
  const employees = list.map((original) => {
    const person = original as EmployeeRecord & { role?: string }
    let next: EmployeeRecord & { role?: string } = person
    if (typeof person.firstName !== 'string') {
      const parts = splitName(person.name ?? '')
      next = { ...withoutParts(next), ...parts }
    }
    const name = fullName(next)
    if (name && name !== next.name) next = { ...next, name }
    if (next.role !== undefined && !isEmployeeRole(next.role)) {
      const typed = String(next.role)
      const { role: _role, ...rest } = next
      const matched = matchRole(typed)
      next = matched ? { ...rest, role: matched } : { ...rest, legacyRole: typed }
    }
    if (isEmployeeRole(next.role) && next.legacyRole !== undefined) {
      const { legacyRole: _legacy, ...rest } = next
      next = rest
    }
    if (next !== person) changed = true
    return next as EmployeeRecord
  })
  return changed ? { ...state, employees } : state
}

const withoutParts = (person: EmployeeRecord): EmployeeRecord => {
  const { firstName: _first, middleName: _middle, lastName: _last, ...rest } = person
  return rest as EmployeeRecord
}

/** A record's name parts with the optional ones left out when blank. */
export function nameParts(fields: { firstName: string; middleName: string; lastName: string }): NameParts {
  return { firstName: fields.firstName, ...(fields.middleName ? { middleName: fields.middleName } : {}), ...(fields.lastName ? { lastName: fields.lastName } : {}) }
}

/** What a record still needs before it is complete: a last name, a listed role, email and phone. */
export function missingDetails(person: EmployeeRecord): string[] {
  return [!person.lastName && 'last name', !person.role && 'role', !person.email && 'email', !person.phone && 'phone'].filter((item): item is string => !!item)
}
