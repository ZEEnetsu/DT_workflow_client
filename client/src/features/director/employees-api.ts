import { cleanEmployee, type Employee, type EmployeeFields } from '../../domain/employee-fields'
import type { RecordEvent } from '../../shared/components/ui'

export interface EmployeeEvent extends RecordEvent { employeeId: string }
export interface EmployeeRecords { employees: Employee[]; history: EmployeeEvent[] }

async function request<T>(path = '', method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(`/api/employees${path}`, { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  const result = await response.json().catch(() => null)
  if (!response.ok) throw new Error(result?.error ?? `Employee request failed (${response.status}).`)
  return result as T
}
const at = (employee: Employee, suffix = '') => `/${encodeURIComponent(employee.id)}${suffix}`

export const listEmployees = () => request<EmployeeRecords>()
export const addEmployee = (fields: EmployeeFields) => request<Employee>('', 'POST', cleanEmployee(fields))
/** The EMP Id never changes, so it is not sent with an edit. */
export const updateEmployee = (employee: Employee, fields: EmployeeFields) => { const { empId: _id, ...rest } = cleanEmployee(fields); return request<Employee>(at(employee), 'PUT', { ...rest, revision: employee.revision }) }
export const setEmployeeStatus = (employee: Employee, status: Employee['status']) => request<Employee>(at(employee, '/status'), 'POST', { status, revision: employee.revision })
export const removeEmployee = (employee: Employee) => request<Employee>(at(employee), 'DELETE', { revision: employee.revision })
export const restoreEmployee = (employee: Employee) => request<Employee>(at(employee, '/restore'), 'POST', { revision: employee.revision })
