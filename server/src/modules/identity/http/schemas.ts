import { z } from 'zod'
import { ROLES } from '../domain/access.js'

export const roleSchema = z.enum(ROLES)

export const profileSchema = z.object({
  user: z.object({ id: z.string(), loginId: z.string(), displayName: z.string(), email: z.string().nullable(), roles: z.array(roleSchema) }),
  permissions: z.array(z.string()).describe('Everything this user may do, e.g. "rfq:send".'),
  workspaces: z.array(z.object({ key: z.string(), label: z.string(), path: z.string() })).describe('Dashboards this user can open.'),
  comingSoon: z.array(z.object({ role: roleSchema, label: z.string() })).describe('Roles whose dashboards are not built yet.'),
})

export const userSummarySchema = z.object({
  id: z.string(),
  loginId: z.string(),
  displayName: z.string(),
  email: z.string().nullable(),
  roles: z.array(roleSchema),
  status: z.enum(['active', 'disabled']),
  lockedUntil: z.string().nullable(),
  createdAt: z.string(),
})

export const roleMatrixSchema = z.array(z.object({ role: roleSchema, label: z.string(), permissions: z.array(z.string()) }))

/** Blank clears the address. */
export const emailInput = z.union([z.literal(''), z.email().max(254)])

export const errorSchema = z.object({ error: z.string(), code: z.string() })
export const noContent = z.null().describe('No content')
