import { z } from 'zod'
import { ROLES } from '../domain/access.js'

export const roleSchema = z.enum(ROLES)

export const profileSchema = z.object({
  user: z.object({ id: z.string(), loginId: z.string(), displayName: z.string(), email: z.string().nullable(), roles: z.array(roleSchema), employeeId: z.string().nullable().describe('The employee record this login belongs to; null when it has none.') }),
  permissions: z.array(z.string()).describe('Everything this user may do, e.g. "rfq:send".'),
  workspaces: z.array(z.object({ key: z.string(), label: z.string(), path: z.string() })).describe('Dashboards this user can open.'),
  comingSoon: z.array(z.object({ role: roleSchema, label: z.string() })).describe('Roles whose dashboards are not built yet.'),
  activeRole: roleSchema.nullable().describe('Director session workspace; null for other accounts.'),
  mustChangePassword: z.boolean().describe('True: the session may only change its password (a reset, or rules the old one no longer meets).'),
})

export const userSummarySchema = z.object({
  id: z.string(),
  loginId: z.string(),
  displayName: z.string(),
  email: z.string().nullable(),
  roles: z.array(roleSchema),
  status: z.enum(['active', 'disabled']),
  lockedUntil: z.string().nullable(),
  mustChangePassword: z.boolean(),
  allowedIps: z.array(z.string()),
  allowedHours: z.object({ days: z.array(z.number()), from: z.string(), to: z.string() }).nullable(),
  employeeId: z.string().nullable().describe('The employee record the login belongs to; null for Developer and Job floor screen logins and older unlinked ones.'),
  createdAt: z.string(),
})

export const roleMatrixSchema = z.array(z.object({ role: roleSchema, label: z.string(), permissions: z.array(z.string()) }))

/** Blank clears the address. */
export const emailInput = z.union([z.literal(''), z.email().max(254)])

export const errorSchema = z.object({ error: z.string(), code: z.string() })
export const noContent = z.null().describe('No content')

/** What a browser sends to prove it is a device: its public key, fingerprint, a server nonce and the signature. */
export const deviceProofSchema = z.object({
  publicKey: z.object({ kty: z.string().max(8), crv: z.string().max(8), x: z.string().max(64), y: z.string().max(64) }),
  fingerprint: z.record(z.string().max(32), z.string().max(400)),
  nonce: z.string().max(64),
  signature: z.string().max(128),
})

export const deviceStateSchema = z.object({
  state: z.enum(['unknown', 'seen', 'pending', 'approved', 'changed', 'revoked']),
  mode: z.enum(['off', 'watch', 'enforce']),
  code: z.string().optional(),
  codeExpiresAt: z.string().optional(),
})
