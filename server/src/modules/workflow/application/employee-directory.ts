import type pg from 'pg'
import type { EmployeeDirectory, EmployeeSnapshot } from '../../identity/domain/employee-link.js'
import { readState, WORKFLOW_LOCK, type EmployeeRecord } from './state.js'

/** What a login needs of a record. */
export const snapshotOf = (person: EmployeeRecord): EmployeeSnapshot => ({
  id: person.id, empId: person.empId, name: person.name, email: person.email ?? null, role: person.role ?? null, active: !person.removedAt && person.status === 'Active',
})

/** The employee directory for the logins: read from the workflow state, locked with the workflow's write lock. */
export function employeeDirectory(pool: pg.Pool): EmployeeDirectory {
  return {
    async find(id) {
      const person = (await readState(pool)).state.employees?.find((item) => item.id === id)
      return person ? snapshotOf(person) : null
    },
    async list() {
      return ((await readState(pool)).state.employees ?? []).filter((person) => !person.removedAt).map(snapshotOf)
    },
    async whileLocked(fn) {
      const client = await pool.connect()
      try {
        await client.query('begin')
        await client.query('select pg_advisory_xact_lock(hashtext($1))', [WORKFLOW_LOCK])
        const result = await fn()
        await client.query('commit')
        return result
      } catch (error) {
        await client.query('rollback')
        throw error
      } finally {
        client.release()
      }
    },
  }
}
