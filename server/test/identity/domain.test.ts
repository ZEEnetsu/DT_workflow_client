import { describe, expect, it } from 'vitest'
import { comingSoonFor, permissionsFor, ROLE_PERMISSIONS, ROLES, workspacesFor } from '../../src/modules/identity/domain/access.js'
import { LOCKOUT, normalizeLoginId, normalizeRoles, User } from '../../src/modules/identity/domain/user.js'

const at = (minute: number) => new Date(Date.UTC(2026, 9, 1, 9, minute))
const newUser = () => User.create({ id: 'u1', loginId: 'PPC', displayName: '  Rahul   Mehta ', roles: ['ppc'], passwordHash: 'hash', now: at(0) })

describe('role permissions (RBAC matrix)', () => {
  it('gives Designer the engineering permissions and nothing from procurement', () => {
    const designer = permissionsFor(['designer'])
    expect(designer).toContain('parts.design:write')
    expect(designer).toContain('drawings:upload')
    expect(designer).toContain('drawings:download')
    expect(designer).not.toContain('rfq:send')
    expect(designer).not.toContain('parts.planning:write')
  })

  it('gives PPC planning and procurement, but not design edits or user management', () => {
    const ppc = permissionsFor(['ppc'])
    expect(ppc).toEqual(expect.arrayContaining(['parts.planning:write', 'quotations:write', 'rfq:send', 'orders:send', 'vendors:read', 'machinists:read', 'machinists:write']))
    expect(ppc).not.toContain('vendors:write')
    expect(ppc).not.toContain('vendors:create')
    expect(ppc).not.toContain('vendors:delete')
    expect(permissionsFor(['director'])).toEqual(expect.arrayContaining(['vendors:read', 'vendors:create', 'vendors:write', 'vendors:delete']))
    expect(permissionsFor(['director'])).not.toContain('machinists:write')
    // Only the Director cancels vendor orders; PPC sends them and may only ask for a cancellation.
    expect(permissionsFor(['director'])).toContain('orders:cancel')
    for (const role of ['developer', 'designer', 'ppc', 'mechanist', 'quality', 'assembly', 'electrical'] as const) expect(permissionsFor([role])).not.toContain('orders:cancel')
    expect(permissionsFor(['director'])).not.toContain('orders:send')
    // The Director sees part previews on the Part journey, but never downloads original PDFs.
    expect(permissionsFor(['director'])).toContain('drawings:read')
    expect(permissionsFor(['director'])).not.toContain('drawings:download')
    expect(ppc).not.toContain('parts.design:write')
    expect(ppc).not.toContain('users:manage')
    expect(ppc).not.toContain('drawings:download')
  })

  it('grants Mechanist own work controls and Electrical Head and Purchase their STD workspaces', () => {
    expect(ROLE_PERMISSIONS.mechanist).toEqual(['shopfloor:read', 'shopfloor:write', 'drawings:read'])
    expect(ROLE_PERMISSIONS.electrical).toEqual(['std:read', 'std:import', 'std:approve', 'std:assign'])
    expect(ROLE_PERMISSIONS.purchase).toContain('std:purchase')
    expect(ROLE_PERMISSIONS.purchase).toEqual(expect.arrayContaining(['vendors:read', 'vendors:create', 'vendors:write']))
    expect(ROLE_PERMISSIONS.purchase).not.toContain('vendors:delete')
    expect(ROLE_PERMISSIONS.purchase_minor).toContain('std:minor:receive')
    expect(ROLE_PERMISSIONS.purchase_minor).not.toContain('vendors:read')
    expect(ROLE_PERMISSIONS.purchase_minor).not.toContain('std:purchase')
    expect(ROLE_PERMISSIONS.purchase).not.toContain('std:minor:receive')
    expect(comingSoonFor(['mechanist'])).toEqual([])
    expect(comingSoonFor(['quality', 'assembly'])).toEqual([])
    // The shop-floor screen acts for any machinist and sees drawings in the viewer, but no sheets, plans or downloads.
    expect(ROLE_PERMISSIONS.shopfloor).toEqual(['shopfloor:read', 'shopfloor:write', 'drawings:read'])
    expect(comingSoonFor(['shopfloor'])).toEqual([])
    expect(ROLES).toHaveLength(11)
  })

  it('gives Quality and Assembly their boards and view-only drawings, never the part sheets or PDF downloads', () => {
    expect(ROLE_PERMISSIONS.quality).toEqual(['quality:read', 'quality:inspect', 'drawings:read'])
    expect(ROLE_PERMISSIONS.assembly).toEqual(['assembly:read', 'assembly:write', 'drawings:read'])
    expect([...permissionsFor(['quality'])].sort()).toEqual(['drawings:read', 'quality:inspect', 'quality:read'])
    expect([...permissionsFor(['assembly'])].sort()).toEqual(['assembly:read', 'assembly:write', 'drawings:read'])
    for (const role of ['quality', 'assembly'] as const) {
      expect(permissionsFor([role])).not.toContain('drawings:download')
      expect(permissionsFor([role])).not.toContain('parts:read')
      expect(permissionsFor([role])).not.toContain('quality.returns:write')
    }
    // PPC confirms Quality returns but cannot inspect; nobody else touches either board.
    expect(permissionsFor(['ppc'])).toContain('quality.returns:write')
    expect(permissionsFor(['ppc'])).not.toContain('quality:inspect')
    for (const role of ['developer', 'director', 'designer', 'mechanist', 'electrical'] as const) {
      expect(permissionsFor([role]).filter((permission) => permission.startsWith('quality') || permission.startsWith('assembly'))).toEqual([])
    }
    expect(workspacesFor(['quality']).map((workspace) => workspace.path)).toEqual(['/quality'])
    expect(workspacesFor(['assembly']).map((workspace) => workspace.path)).toEqual(['/assembly'])
  })

  it('derives protected routes from roles and merges roles', () => {
    expect(workspacesFor(['designer']).map((workspace) => workspace.key)).toEqual(['designer'])
    expect(workspacesFor(['designer', 'ppc']).map((workspace) => workspace.key)).toEqual(['designer', 'ppc'])
    expect(workspacesFor(['director']).map((workspace) => workspace.key)).toEqual(['director'])
  })
})

describe('user rules', () => {
  it('normalizes login IDs and names, and validates roles', () => {
    expect(normalizeLoginId('  Priya.Nair ')).toBe('priya.nair')
    // A staff login's ID is its EMP Id: short ones and "/" are fine.
    expect(normalizeLoginId('E7')).toBe('e7')
    expect(normalizeLoginId(' DT/2026_07 ')).toBe('dt/2026_07')
    expect(() => normalizeLoginId('---')).toThrow(/1–32/)
    expect(() => normalizeLoginId('x'.repeat(33))).toThrow(/1–32/)
    expect(() => normalizeLoginId('has space')).toThrow()
    expect(newUser().loginId).toBe('ppc')
    expect(newUser().displayName).toBe('Rahul Mehta')
    expect(() => normalizeRoles([])).toThrow(/at least one role/)
    expect(() => normalizeRoles(['owner'])).toThrow(/Unknown role: owner/)
  })

  it(`locks after ${LOCKOUT.maxFailedAttempts} failures within ${LOCKOUT.windowMinutes} minutes, for ${LOCKOUT.lockMinutes} minutes`, () => {
    const user = newUser()
    for (let minute = 1; minute < LOCKOUT.maxFailedAttempts; minute++) user.recordFailedLogin(at(minute))
    expect(user.isLocked(at(5))).toBe(false)
    user.recordFailedLogin(at(5))
    expect(user.isLocked(at(6))).toBe(true)
    expect(user.isLocked(at(5 + LOCKOUT.lockMinutes))).toBe(false)
    expect(user.pullEvents().map((event) => event.type)).toContain('AccountLocked')
  })

  it('starts counting again when earlier failures are older than the window', () => {
    const user = newUser()
    for (let minute = 0; minute < 4; minute++) user.recordFailedLogin(at(minute))
    user.recordFailedLogin(at(40))
    expect(user.isLocked(at(41))).toBe(false)
    expect(user.toProps().failedAttempts).toBe(1)
  })

  it('records an event for each change', () => {
    const user = newUser()
    user.setRoles(['ppc', 'designer'], at(1))
    user.setStatus('disabled', at(2))
    expect(user.pullEvents().map((event) => event.type)).toEqual(['UserCreated', 'UserRolesChanged', 'UserStatusChanged'])
    expect(user.pullEvents()).toEqual([])
  })

  it('normalizes profile changes, audits the old login ID and skips an unchanged profile', () => {
    const user = newUser()
    user.pullEvents()
    user.setProfile({ loginId: '  RAHUL.Mehta ', displayName: ' Rahul   Kumar ' }, at(1))
    expect(user.toProps()).toMatchObject({ loginId: 'rahul.mehta', displayName: 'Rahul Kumar', updatedAt: at(1) })
    expect(user.pullEvents()).toEqual([{
      type: 'UserProfileChanged', userId: 'u1', loginId: 'ppc', at: at(1),
      detail: { from: { loginId: 'ppc', displayName: 'Rahul Mehta' }, to: { loginId: 'rahul.mehta', displayName: 'Rahul Kumar' } },
    }])
    user.setProfile({ loginId: ' RAHUL.MEHTA ', displayName: 'Rahul  Kumar' }, at(2))
    expect(user.pullEvents()).toEqual([])
    expect(user.toProps().updatedAt).toEqual(at(1))
    expect(() => user.setProfile({ loginId: 'invalid id', displayName: 'Name' }, at(3))).toThrow(/Login ID/)
    expect(() => user.setProfile({ loginId: 'valid-id', displayName: '   ' }, at(3))).toThrow(/Name/)
    expect(user.loginId).toBe('rahul.mehta')
  })

  it('unlocks a reset without requiring a change and retains the existing password-change defaults', () => {
    const user = newUser()
    for (let i = 0; i < 5; i++) user.recordFailedLogin(at(1))
    user.pullEvents()
    user.changePassword('permanent-hash', at(2), { reset: true, mustChange: false })
    expect(user.toProps()).toMatchObject({ passwordHash: 'permanent-hash', mustChangePassword: false, lockedUntil: null, failedAttempts: 0 })
    expect(user.pullEvents()[0]).toMatchObject({ type: 'PasswordChanged', detail: { reset: true, mustChange: false } })
    user.changePassword('temporary-hash', at(3), { reset: true })
    expect(user.toProps().mustChangePassword).toBe(true)
    user.changePassword('own-hash', at(4))
    expect(user.toProps().mustChangePassword).toBe(false)
  })

  it('returns the deletion event without changing account state', () => {
    const user = newUser()
    user.pullEvents()
    const before = user.toProps()
    expect(user.deleted(at(1))).toEqual([{
      type: 'UserDeleted', userId: 'u1', loginId: 'ppc', at: at(1), detail: { displayName: 'Rahul Mehta', roles: ['ppc'], email: null },
    }])
    expect(user.toProps()).toEqual(before)
    expect(user.pullEvents()).toEqual([])
  })
})
