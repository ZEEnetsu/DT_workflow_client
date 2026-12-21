import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { employeeIssues, fullName, matchRole, signsIn, splitName, type EmployeeFields } from '../../src/shared/domain/employee-rules.js'

const fields: EmployeeFields = { empId: 'EMP-014', firstName: 'Ravi', middleName: '', lastName: 'Kumar', role: 'ppc', email: 'ravi@denso.in', phone: '98765 43210', address: '' }

describe('employee rules', () => {
  it('is the same file the client checks with', () => {
    const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8').replace(/\r\n/g, '\n')
    expect(read('../../../client/src/domain/employee-rules.ts')).toBe(read('../../src/shared/domain/employee-rules.ts'))
  })

  it('needs first and last name, a listed role, email and phone; the EMP Id only for a new record', () => {
    expect(employeeIssues(fields)).toEqual({})
    expect(employeeIssues({ ...fields, empId: '', firstName: ' ', lastName: '', role: 'Stores lead', email: '', phone: '' })).toEqual({
      empId: 'EMP Id is required.', firstName: 'First name is required.', lastName: 'Last name is required.', role: 'Choose a role from the list.', email: 'Email is required.', phone: 'Phone number is required.',
    })
    expect(employeeIssues({ ...fields, empId: '' }, { newRecord: false })).toEqual({})
    expect(employeeIssues({ ...fields, middleName: 'x'.repeat(41), email: 'nope', phone: '12' })).toEqual({ middleName: 'Middle name can be at most 40 characters.', email: 'Enter a valid email address, like name@company.com.', phone: 'Enter a valid phone number (7 to 15 digits).' })
  })

  it('splits an older single name, joins the parts, and reads older typed roles', () => {
    expect(splitName('  Asha  ')).toEqual({ firstName: 'Asha' })
    expect(splitName('Asha Patil')).toEqual({ firstName: 'Asha', lastName: 'Patil' })
    expect(splitName('Sri Lakshmi Devi Rao')).toEqual({ firstName: 'Sri', middleName: 'Lakshmi Devi', lastName: 'Rao' })
    expect(fullName({ firstName: 'Ravi', middleName: ' ', lastName: 'Kumar' })).toBe('Ravi Kumar')
    expect([matchRole('quality'), matchRole(' Electrical '), matchRole('Purchase'), matchRole('purchase minor'), matchRole('Mechanist'), matchRole('Tea boy')]).toEqual(['quality', 'electrical', 'purchase', 'purchase_minor', 'machinist', undefined])
    expect([signsIn('director'), signsIn('purchase_minor'), signsIn('machinist'), signsIn('developer')]).toEqual([true, true, false, false])
  })
})
