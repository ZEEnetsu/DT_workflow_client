import { roleLabel, signsIn } from '../../../shared/domain/employee-rules.js'
import type { Role } from './access.js'

/**
 * What a login needs of its employee record. Staff logins belong to one record each (users.employee_id): the login
 * ID is the record's EMP Id, and its name, email, role and whether it may sign in follow the record.
 */
export interface EmployeeSnapshot {
  id: string
  empId: string
  name: string
  email: string | null
  /** A key from the employee role list; null while an older record has no listed role yet. */
  role: string | null
  /** Not deleted and not on hold. */
  active: boolean
}

/** The employee directory as the logins see it. The workflow module keeps the records and provides this. */
export interface EmployeeDirectory {
  find(id: string): Promise<EmployeeSnapshot | null>
  /** Every record that is not deleted, for the Developer's pickers. */
  list(): Promise<EmployeeSnapshot[]>
  /** Runs `fn` while no employee record can change (the workflow lock), so a login is made from the record as it stands. */
  whileLocked<T>(fn: () => Promise<T>): Promise<T>
}

/** The role a record gives its login: its role when that role signs in (the keys match the app roles); null otherwise. */
export const loginRoleOf = (employee: Pick<EmployeeSnapshot, 'role'>): Role | null => signsIn(employee.role) ? employee.role as Role : null

/** Why a record can't have a working login now, or null when it can. */
export function cannotSignIn(employee: EmployeeSnapshot): string | null {
  if (!employee.active) return `${employee.name} (${employee.empId}) is not active in the employee directory.`
  if (!employee.role) return `${employee.name} (${employee.empId}) has no role from the list yet. The Director picks one first.`
  if (!loginRoleOf(employee)) return `${employee.name} (${employee.empId}) is ${roleLabel(employee.role)}, a role kept on record only; it doesn't sign in.`
  return null
}
