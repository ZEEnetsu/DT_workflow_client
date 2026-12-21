import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import type { IdentityService } from '../application/identity-service.js'
import { DEVICE_NAME_MAX } from '../domain/device.js'
import { IDENTITY_EVENT_TYPES } from '../domain/events.js'
import { SECURITY_MODES } from '../domain/security-settings.js'
import { requestInfo, requireAuth, requirePermission } from './auth-plugin.js'
import { emailInput, errorSchema, noContent, roleMatrixSchema, roleSchema, userSummarySchema } from './schemas.js'

const idParams = z.object({ id: z.uuid() })
const failures = { 401: errorSchema, 403: errorSchema }
const changeFailures = { 400: errorSchema, 404: errorSchema, 409: errorSchema, ...failures }
const ids = z.array(z.uuid()).max(500)
const hours = z.object({ days: z.array(z.number().int()).max(7), from: z.string().max(5), to: z.string().max(5) }).nullable()
const fingerprint = z.record(z.string(), z.string())
const change = z.object({ key: z.string(), label: z.string(), from: z.string(), to: z.string(), locking: z.boolean() })

const deviceSchema = z.object({
  id: z.string(), name: z.string().nullable(), status: z.enum(['seen', 'pending', 'approved', 'changed', 'revoked']), summary: z.string(),
  requesterName: z.string().nullable(), requesterNote: z.string().nullable(), requestCode: z.string().nullable(), requestExpiresAt: z.string().nullable(),
  fingerprint, changes: z.array(change), firstIp: z.string().nullable(), lastIp: z.string().nullable(), userAgent: z.string().nullable(),
  lastSeenAt: z.string(), lastSignInAt: z.string().nullable(), createdAt: z.string(), approvedAt: z.string().nullable(), approvedBy: z.string().nullable(),
  revokedAt: z.string().nullable(), accountIds: z.array(z.string()), seenAccountIds: z.array(z.string()), unused: z.boolean(),
})
const overviewSchema = z.object({
  mode: z.enum(SECURITY_MODES), currentDeviceId: z.string().nullable(), devices: z.array(deviceSchema),
  accounts: z.array(z.object({ id: z.string(), loginId: z.string(), displayName: z.string(), roles: z.array(roleSchema), status: z.enum(['active', 'disabled']) })),
})
const accountSchema = userSummarySchema.extend({ deviceIds: z.array(z.string()) })
const employeeSchema = z.object({
  id: z.string(), empId: z.string(), name: z.string(), email: z.string().nullable(), role: z.string().nullable(), active: z.boolean(),
  loginRole: roleSchema.nullable(), hasLogin: z.boolean(), problem: z.string().nullable().describe('Why this record cannot have a working login now'),
})
const settingsSchema = z.object({
  mode: z.enum(SECURITY_MODES),
  password: z.object({ minLength: z.number(), requireLetterAndNumber: z.boolean(), expiryDays: z.number(), historyCount: z.number() }),
  lockout: z.object({ maxFailedAttempts: z.number(), windowMinutes: z.number(), lockMinutes: z.number() }),
})
const settingsViewSchema = z.object({
  settings: settingsSchema,
  accountsWithoutDevice: z.array(z.object({ id: z.string(), loginId: z.string(), displayName: z.string() })),
  currentDeviceReady: z.boolean(),
})
const signedOut = z.object({ sessionsEnded: z.number() })
const logSchema = z.object({
  total: z.number(),
  rows: z.array(z.object({
    id: z.string(), type: z.string(), at: z.string(), loginId: z.string(), ip: z.string().nullable(), userAgent: z.string().nullable(), detail: z.record(z.string(), z.unknown()).nullable(),
    user: z.object({ id: z.string(), loginId: z.string(), displayName: z.string() }).nullable(),
    actor: z.object({ id: z.string(), loginId: z.string() }).nullable(),
    device: z.object({ id: z.string(), name: z.string().nullable() }).nullable(),
  })),
})

/**
 * The Developer panel. Mounted at /api/developer: accounts, devices and their accounts, sign-in rules, security
 * settings and the security log. Developer accounts themselves are changed only from the server's command line.
 */
export const developerRoutes: FastifyPluginAsyncZod<{ identity: IdentityService }> = async (app, { identity }) => {
  const developer = identity.developer
  const source = (request: Parameters<typeof requireAuth>[0]) => ({ actor: requireAuth(request) })

  // ---- Accounts ----

  app.get('/users', {
    preHandler: requirePermission('users:read'),
    schema: { tags: ['developer'], summary: 'Accounts with their devices and sign-in rules', response: { 200: z.array(accountSchema), ...failures } },
  }, async () => developer.accounts())

  app.get('/roles', {
    preHandler: requirePermission('users:read'),
    schema: { tags: ['developer'], summary: 'Roles and the permissions each one grants', response: { 200: roleMatrixSchema, ...failures } },
  }, async () => identity.roleMatrix())

  app.get('/employees', {
    preHandler: requirePermission('users:manage'),
    schema: { tags: ['developer'], summary: 'Employee records a login can be made for or linked to (no phone or address)', response: { 200: z.array(employeeSchema), ...failures } },
  }, async () => identity.employeesForLogins())

  app.post('/users', {
    preHandler: requirePermission('users:manage'),
    schema: {
      tags: ['developer'],
      summary: 'Create a staff login for an employee (its ID is the EMP Id; name, email and role come from the record), or the shared Job floor screen login. It chooses its own password at first sign-in unless mustChangePassword is false',
      body: z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('employee'), employeeId: z.string().min(1).max(80), password: z.string().max(256).optional(), mustChangePassword: z.boolean().optional() }).strict(),
        z.object({ kind: z.literal('screen'), loginId: z.string().min(1).max(64), displayName: z.string().min(1).max(80), password: z.string().max(256).optional(), mustChangePassword: z.boolean().optional() }).strict(),
      ]),
      response: { 201: userSummarySchema, ...changeFailures },
    },
  }, async (request, reply) => {
    const body = request.body
    const created = body.kind === 'employee'
      ? await identity.createEmployeeLogin(body.employeeId, body, requestInfo(request), source(request))
      : await identity.createScreenLogin(body, requestInfo(request), source(request))
    return reply.status(201).send(created)
  })

  app.post('/users/:id/link-employee', {
    preHandler: requirePermission('users:manage'),
    schema: {
      tags: ['developer'], summary: 'An older login joins its employee record: its ID becomes the EMP Id, its name, email and role the record\'s; it is signed out', params: idParams,
      body: z.object({ employeeId: z.string().min(1).max(80) }).strict(), response: { 200: userSummarySchema, ...changeFailures },
    },
  }, async (request) => identity.linkEmployee(request.params.id, request.body.employeeId, requestInfo(request), source(request)))

  app.put('/users/:id/profile', {
    preHandler: requirePermission('users:manage'),
    schema: {
      tags: ['developer'], summary: 'Rename a business account; a new login ID signs it out everywhere', params: idParams,
      body: z.object({ loginId: z.string().min(1).max(64), displayName: z.string().min(1).max(80) }), response: { 200: userSummarySchema, ...changeFailures },
    },
  }, async (request) => identity.setProfile(request.params.id, request.body, requestInfo(request), source(request)))

  app.delete('/users/:id', {
    preHandler: requirePermission('users:manage'),
    schema: { tags: ['developer'], summary: 'Permanently delete a disabled business account', params: idParams, response: { 204: noContent, ...changeFailures } },
  }, async (request, reply) => {
    await identity.deleteUser(request.params.id, requestInfo(request), source(request))
    return reply.status(204).send(null)
  })

  app.put('/users/:id/roles', {
    preHandler: requirePermission('users:manage'),
    schema: { tags: ['developer'], summary: 'Replace a business account\'s roles', params: idParams, body: z.object({ roles: z.array(roleSchema).min(1) }), response: { 200: userSummarySchema, ...changeFailures } },
  }, async (request) => identity.setRoles(request.params.id, request.body.roles, requestInfo(request), source(request)))

  app.post('/users/:id/reset-password', {
    preHandler: requirePermission('users:manage'),
    schema: {
      tags: ['developer'], summary: 'Set a password (the shared default when none is given), unlock, sign out; the next sign-in must choose a new one unless mustChangePassword is false', params: idParams,
      body: z.object({ password: z.string().max(256).optional(), mustChangePassword: z.boolean().optional() }).nullish(),
      response: { 200: userSummarySchema, ...changeFailures },
    },
  }, async (request) => identity.resetPassword(request.params.id, request.body?.password, requestInfo(request), source(request), request.body?.mustChangePassword ?? true))

  app.put('/users/:id/email', {
    preHandler: requirePermission('users:manage'),
    schema: { tags: ['developer'], summary: 'Set or clear an account\'s email', params: idParams, body: z.object({ email: emailInput }), response: { 200: userSummarySchema, ...changeFailures } },
  }, async (request) => identity.setEmail(request.params.id, request.body.email, requestInfo(request), source(request)))

  app.put('/users/:id/status', {
    preHandler: requirePermission('users:manage'),
    schema: {
      tags: ['developer'], summary: 'Enable or disable an account; disabling signs it out', params: idParams,
      body: z.object({ status: z.enum(['active', 'disabled']) }), response: { 200: userSummarySchema, ...changeFailures },
    },
  }, async (request) => identity.setStatus(request.params.id, request.body.status, requestInfo(request), source(request)))

  app.put('/users/:id/devices', {
    preHandler: requirePermission('devices:manage'),
    schema: { tags: ['developer'], summary: 'Exactly these devices for the account', params: idParams, body: z.object({ deviceIds: ids }), response: { 200: accountSchema, ...changeFailures } },
  }, async (request) => developer.setUserDevices(requireAuth(request), request.params.id, request.body.deviceIds, requestInfo(request)))

  app.put('/users/:id/rules', {
    preHandler: requirePermission('security:manage'),
    schema: {
      tags: ['developer'], summary: 'Networks (IPs or ranges) and IST hours the account may sign in from; empty = any', params: idParams,
      body: z.object({ allowedIps: z.array(z.string().max(64)).max(100), allowedHours: hours }), response: { 200: accountSchema, ...changeFailures },
    },
  }, async (request) => developer.setRules(requireAuth(request), request.params.id, request.body, requestInfo(request)))

  app.post('/users/:id/sign-out', {
    preHandler: requirePermission('security:manage'),
    schema: { tags: ['developer'], summary: 'End all of the account\'s sessions', params: idParams, response: { 200: signedOut, ...changeFailures } },
  }, async (request) => developer.signOutUser(requireAuth(request), request.params.id, requestInfo(request)))

  app.post('/sign-out-everyone', {
    preHandler: requirePermission('security:manage'),
    schema: { tags: ['developer'], summary: 'End every session except your own', response: { 200: signedOut, ...failures } },
  }, async (request) => developer.signOutEveryone(requireAuth(request), requestInfo(request)))

  // ---- Devices ----

  app.get('/devices', {
    preHandler: requirePermission('devices:manage'),
    schema: { tags: ['developer'], summary: 'Every device with its accounts, plus the account list', response: { 200: overviewSchema, ...failures } },
  }, async (request) => developer.overview(requireAuth(request)))

  app.post('/devices/:id/approve', {
    preHandler: requirePermission('devices:manage'),
    schema: {
      tags: ['developer'], summary: 'Approve a request, a seen or revoked device, or a changed device\'s new fingerprint', params: idParams,
      body: z.object({ name: z.string().max(DEVICE_NAME_MAX * 2), accountIds: ids }), response: { 200: deviceSchema, ...changeFailures },
    },
  }, async (request) => developer.approve(requireAuth(request), request.params.id, request.body, requestInfo(request)))

  app.post('/devices/approve-seen', {
    preHandler: requirePermission('devices:manage'),
    schema: {
      tags: ['developer'], summary: 'Approve several devices seen in Watch mode at once',
      body: z.object({ items: z.array(z.object({ deviceId: z.uuid(), name: z.string().max(DEVICE_NAME_MAX * 2), accountIds: ids })).min(1).max(200) }),
      response: { 200: overviewSchema, ...changeFailures },
    },
  }, async (request) => developer.approveSeen(requireAuth(request), request.body.items, requestInfo(request)))

  app.put('/devices/:id', {
    preHandler: requirePermission('devices:manage'),
    schema: { tags: ['developer'], summary: 'Rename a device', params: idParams, body: z.object({ name: z.string().max(DEVICE_NAME_MAX * 2) }), response: { 200: deviceSchema, ...changeFailures } },
  }, async (request) => developer.rename(requireAuth(request), request.params.id, request.body.name, requestInfo(request)))

  app.put('/devices/:id/accounts', {
    preHandler: requirePermission('devices:manage'),
    schema: { tags: ['developer'], summary: 'Exactly these accounts on the device', params: idParams, body: z.object({ accountIds: ids }), response: { 200: deviceSchema, ...changeFailures } },
  }, async (request) => developer.setDeviceAccounts(requireAuth(request), request.params.id, request.body.accountIds, requestInfo(request)))

  app.post('/devices/:id/revoke', {
    preHandler: requirePermission('devices:manage'),
    schema: { tags: ['developer'], summary: 'Refuse the device from now on and end its sessions', params: idParams, response: { 200: deviceSchema, ...changeFailures } },
  }, async (request) => developer.revoke(requireAuth(request), request.params.id, requestInfo(request)))

  app.post('/devices/:id/sign-out', {
    preHandler: requirePermission('security:manage'),
    schema: { tags: ['developer'], summary: 'End every session on the device', params: idParams, response: { 200: signedOut, ...changeFailures } },
  }, async (request) => developer.signOutDevice(requireAuth(request), request.params.id, requestInfo(request)))

  app.put('/matrix', {
    preHandler: requirePermission('devices:manage'),
    schema: {
      tags: ['developer'], summary: 'Save account × device ticks together',
      body: z.object({ changes: z.array(z.object({ deviceId: z.uuid(), userId: z.uuid(), assigned: z.boolean() })).min(1).max(2000) }),
      response: { 200: overviewSchema, ...changeFailures },
    },
  }, async (request) => developer.saveMatrix(requireAuth(request), request.body.changes, requestInfo(request)))

  // ---- Settings and log ----

  app.get('/settings', {
    preHandler: requirePermission('security:read'),
    schema: { tags: ['developer'], summary: 'Lock mode, password rules, lockout, and who Enforce would block', response: { 200: settingsViewSchema, ...failures } },
  }, async (request) => developer.settingsView(requireAuth(request)))

  app.put('/settings', {
    preHandler: requirePermission('security:manage'),
    schema: { tags: ['developer'], summary: 'Save security settings', body: settingsSchema, response: { 200: settingsViewSchema, ...changeFailures } },
  }, async (request) => developer.saveSettings(requireAuth(request), request.body, requestInfo(request)))

  app.get('/log', {
    preHandler: requirePermission('security:read'),
    schema: {
      tags: ['developer'], summary: 'Security log, newest first',
      querystring: z.object({
        type: z.union([z.enum(IDENTITY_EVENT_TYPES), z.array(z.enum(IDENTITY_EVENT_TYPES))]).optional(),
        userId: z.uuid().optional(), deviceId: z.uuid().optional(),
        from: z.iso.datetime({ offset: true }).optional(), to: z.iso.datetime({ offset: true }).optional(),
        limit: z.coerce.number().int().min(1).max(200).optional(), offset: z.coerce.number().int().min(0).max(1_000_000).optional(),
      }),
      response: { 200: logSchema, ...failures },
    },
  }, async (request) => {
    const { type, from, to, ...rest } = request.query
    return developer.log({ ...rest, types: type === undefined ? undefined : [type].flat(), from: from ? new Date(from) : undefined, to: to ? new Date(to) : undefined })
  })
}
