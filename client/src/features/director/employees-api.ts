import { cleanEmployee, type DeviceLock, type Employee, type EmployeeFields, type LegacyMachinist, type LoginChange } from '../../domain/employee-fields'
import type { RecordEvent } from '../../shared/components/ui'

export interface EmployeeEvent extends RecordEvent { employeeId: string; machinistId?: string }
export interface EmployeeRecords {
  employees: Employee[]
  /** PPC's older machinists that are not in the directory yet. */
  legacyMachinists: LegacyMachinist[]
  /** The device lock mode: while it is enforced, a login without a device can't sign in. */
  deviceLock: DeviceLock
  history: EmployeeEvent[]
}
/** A saved record, with what the save did to its login. */
export type Saved = Employee & { loginChange?: LoginChange }

async function request<T>(path = '', method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(`/api/employees${path}`, { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  const result = await response.json().catch(() => null)
  if (!response.ok) throw new Error(result?.error ?? `Employee request failed (${response.status}).`)
  return result as T
}
const at = (employee: Employee, suffix = '') => `/${encodeURIComponent(employee.id)}${suffix}`

export const listEmployees = async (): Promise<EmployeeRecords> => {
  const records = await request<Partial<EmployeeRecords> & Pick<EmployeeRecords, 'employees' | 'history'>>()
  return { legacyMachinists: [], deviceLock: 'off', ...records }
}
export const addEmployee = (fields: EmployeeFields) => request<Saved>('', 'POST', cleanEmployee(fields))
/** The EMP Id never changes, so it is not sent with an edit. */
export const updateEmployee = (employee: Employee, fields: EmployeeFields) => { const { empId: _id, ...rest } = cleanEmployee(fields); return request<Saved>(at(employee), 'PUT', { ...rest, revision: employee.revision }) }
export const setEmployeeStatus = (employee: Employee, status: Employee['status']) => request<Saved>(at(employee, '/status'), 'POST', { status, revision: employee.revision })
export const removeEmployee = (employee: Employee) => request<Saved>(at(employee), 'DELETE', { revision: employee.revision })
export const restoreEmployee = (employee: Employee) => request<Saved>(at(employee, '/restore'), 'POST', { revision: employee.revision })
/** An older machinist joins the directory as a new record (role Machinist). */
export const addFromMachinist = (machinist: LegacyMachinist, fields: EmployeeFields) => request<Saved>(`/from-machinist/${encodeURIComponent(machinist.id)}`, 'POST', { mode: 'new', ...cleanEmployee(fields) })
/** An older machinist is the same person as a Machinist already in the directory. */
export const joinMachinist = (machinist: LegacyMachinist, employee: Employee) => request<Saved>(`/from-machinist/${encodeURIComponent(machinist.id)}`, 'POST', { mode: 'link', employeeId: employee.id, revision: employee.revision })
