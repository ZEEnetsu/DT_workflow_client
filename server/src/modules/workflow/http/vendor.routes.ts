import { randomUUID } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { DomainError } from '../../../shared/domain/errors.js'
import { requireAuth, requirePermission } from '../../identity/http/auth-plugin.js'
import { readState, withLockedState } from '../application/state.js'
import { correction } from '../application/reason-policy.js'

const phone = z.string().trim().max(80).refine((value) => /^[+\d\s().-]+$/.test(value) && value.replace(/\D/g, '').length >= 7 && value.replace(/\D/g, '').length <= 15, 'Enter a valid phone number.')
const createPayload = z.object({
  name: z.string().trim().min(1).max(160), email: z.email().max(254), phone,
  gstNumber: z.string().trim().max(40).default(''), city: z.string().trim().max(120).default(''), address: z.string().trim().max(500).default(''),
}).strict()
const editPayload = z.object({ email: z.email().max(254), phone: z.union([phone, z.literal('')]), revision: z.number().int().nonnegative(), reason: z.string().trim().max(1000).default('') }).strict()

export const vendorRoutes: FastifyPluginAsync<{ pool: pg.Pool }> = async (app, { pool }) => {
  app.get('/vendors', { preHandler: requirePermission('vendors:read') }, async (request) => {
    const { state } = await readState(pool)
    const director = requireAuth(request).permissions.includes('vendors:create')
    return { vendors: state.vendors.map((vendor) => ({ ...vendor, revision: vendor.revision ?? 0 })), history: director ? state.audit.filter((event) => typeof event.vendorCode === 'string') : [] }
  })

  app.post('/vendors', { preHandler: requirePermission('vendors:create') }, async (request) => {
    const auth = requireAuth(request)
    const parsed = createPayload.safeParse(request.body)
    if (!parsed.success) throw new DomainError('invalid', parsed.error.issues[0]?.message ?? 'Invalid vendor.')
    return withLockedState(pool, async (state, _, client) => {
      const largest = Math.max(0, ...state.vendors.map((vendor) => /^VEN-\d+$/.test(String(vendor.code)) ? Number(String(vendor.code).slice(4)) : 0))
      const code = `VEN-${String(largest + 1).padStart(3, '0')}`
      const vendor = { ...parsed.data, code, revision: 1 }
      const changes = Object.entries(parsed.data).map(([field, after]) => ({ field, before: null, after }))
      const event = { id: randomUUID(), partId: null, vendorCode: code, actor: auth.displayName, actorId: auth.userId, role: 'Director', at: new Date().toISOString(), reason: '', changes }
      await client.query('insert into workflow_events(id, part_id, actor_id, actor_name, role, reason, changes, created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, null, auth.userId, auth.displayName, event.role, '', JSON.stringify(changes), event.at])
      return { state: { ...state, vendors: [...state.vendors, vendor], audit: [event, ...state.audit] }, result: vendor }
    })
  })

  app.patch('/vendors/:code', { preHandler: requirePermission('vendors:write') }, async (request) => {
    const auth = requireAuth(request)
    const { code } = request.params as { code: string }
    const parsed = editPayload.safeParse(request.body)
    if (!parsed.success) throw new DomainError('invalid', parsed.error.issues[0]?.message ?? 'Invalid vendor contact.')
    const { email, phone, revision, reason } = parsed.data
    return withLockedState(pool, async (state, _, client) => {
      const index = state.vendors.findIndex((vendor) => vendor.code === code)
      if (index < 0) throw new DomainError('not_found', 'Vendor not found.')
      const before = state.vendors[index]
      if ((before.revision ?? 0) !== revision) throw new DomainError('conflict', 'Vendor changed after you opened it. Refresh the directory.')
      const changes = (['email', 'phone'] as const).filter((field) => before[field] !== (field === 'email' ? email : phone)).map((field) => ({ field, before: before[field], after: field === 'email' ? email : phone }))
      if (!changes.length) return { state, result: { ...before, revision } }
      if (!reason && changes.some((change) => correction(change.field, change.before, change.after))) throw new DomainError('invalid', 'Enter a reason before correcting saved vendor contacts.')
      const vendor = { ...before, email, phone, revision: revision + 1 }
      const event = { id: randomUUID(), partId: null, vendorCode: code, actor: auth.displayName, actorId: auth.userId, role: 'Director', at: new Date().toISOString(), reason, changes }
      await client.query('insert into workflow_events(id, part_id, actor_id, actor_name, role, reason, changes, created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, null, auth.userId, auth.displayName, event.role, reason, JSON.stringify(changes), event.at])
      const vendors = [...state.vendors]; vendors[index] = vendor
      return { state: { ...state, vendors, audit: [event, ...state.audit] }, result: vendor }
    })
  })
}
