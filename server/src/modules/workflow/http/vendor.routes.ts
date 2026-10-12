import { randomUUID } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { DomainError } from '../../../shared/domain/errors.js'
import type { AuthContext } from '../../identity/application/identity-service.js'
import { requireAuth, requirePermission } from '../../identity/http/auth-plugin.js'
import { readState, vendorActive, withLockedState, type WorkflowState } from '../application/state.js'
import { historyValue, phone, vendorAttributes } from '../application/vendor-fields.js'

const details = {
  name: z.string().trim().min(1).max(160), email: z.email().max(254), phone,
  gstNumber: z.string().trim().max(40).default(''), city: z.string().trim().max(120).default(''), address: z.string().trim().max(500).default(''),
  ...vendorAttributes,
}
const FIELDS = Object.keys(details) as (keyof typeof details)[]
// JSONB returns object keys in its own order, so values are compared with sorted keys.
const canonical = (value: unknown) => JSON.stringify(value ?? '', (_, item) => item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
  : item)
// A field missing on an older record reads as its empty form, so saving it unchanged is not an edit.
const blank = (value: unknown) => value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length) || (typeof value === 'object' && !Object.keys(value as object).length)
const same = (before: unknown, after: unknown) => (blank(before) && blank(after)) || canonical(before) === canonical(after)
const createPayload = z.object(details).strict()
// Every detail is editable without a reason; the history records who changed what and when.
// Older records may have no phone, so an edit may keep it blank.
const editPayload = z.object({ ...details, phone: z.union([phone, z.literal('')]), revision: z.number().int().nonnegative() }).strict()
const deletePayload = z.object({ revision: z.number().int().nonnegative() }).strict()

type Change = { field: string; before: unknown; after: unknown }
async function record(client: pg.PoolClient, state: WorkflowState, auth: AuthContext, code: string, reason: string, changes: Change[]) {
  const event = { id: randomUUID(), partId: null, vendorCode: code, actor: auth.displayName, actorId: auth.userId, role: 'Director', at: new Date().toISOString(), reason, changes }
  await client.query('insert into workflow_events(id, part_id, actor_id, actor_name, role, reason, changes, created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, null, auth.userId, auth.displayName, event.role, reason, JSON.stringify(changes), event.at])
  return [event, ...state.audit]
}

/** Parts that would break if this vendor disappeared: vendor-route parts whose order has not been sent. */
function openParts(state: WorkflowState, code: string) {
  return state.parts.filter((part) => {
    const flow = part.ppc.vendor as { selectedVendorCodes?: string[]; winningVendorCode?: string; orderSentAt?: string } | undefined
    return part.ppc.route === 'Vendor' && flow && !flow.orderSentAt && (flow.selectedVendorCodes?.includes(code) || flow.winningVendorCode === code)
  })
}

function vendorAt(state: WorkflowState, code: string, revision: number) {
  const index = state.vendors.findIndex((vendor) => vendor.code === code)
  if (index < 0) throw new DomainError('not_found', 'Vendor not found.')
  const vendor = state.vendors[index]
  if (!vendorActive(vendor)) throw new DomainError('conflict', 'This vendor was deleted.')
  if ((Number(vendor.revision) || 0) !== revision) throw new DomainError('conflict', 'Vendor changed after you opened it. Refresh the directory.')
  return { index, vendor }
}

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
      // Deleted vendors keep their codes, so a code is never handed out twice.
      const largest = Math.max(0, ...state.vendors.map((vendor) => /^VEN-\d+$/.test(String(vendor.code)) ? Number(String(vendor.code).slice(4)) : 0))
      const code = `VEN-${String(largest + 1).padStart(3, '0')}`
      const vendor = { ...parsed.data, code, revision: 1 }
      const audit = await record(client, state, auth, code, 'Vendor created', Object.entries(parsed.data).filter(([, after]) => !blank(after)).map(([field, after]) => ({ field, before: null, after: historyValue(after) })))
      return { state: { ...state, vendors: [...state.vendors, vendor], audit }, result: vendor }
    })
  })

  app.patch('/vendors/:code', { preHandler: requirePermission('vendors:write') }, async (request) => {
    const auth = requireAuth(request)
    const { code } = request.params as { code: string }
    const parsed = editPayload.safeParse(request.body)
    if (!parsed.success) throw new DomainError('invalid', parsed.error.issues[0]?.message ?? 'Invalid vendor details.')
    const { revision, ...next } = parsed.data
    return withLockedState(pool, async (state, _, client) => {
      const { index, vendor: before } = vendorAt(state, code, revision)
      const changes = FIELDS.filter((field) => !same(before[field], next[field])).map((field) => ({ field, before: historyValue(before[field]), after: historyValue(next[field]) }))
      if (!changes.length) return { state, result: { ...before, revision } }
      const vendor = { ...before, ...next, revision: revision + 1 }
      const audit = await record(client, state, auth, code, 'Vendor edited', changes)
      const vendors = [...state.vendors]; vendors[index] = vendor
      return { state: { ...state, vendors, audit }, result: vendor }
    })
  })

  app.delete('/vendors/:code', { preHandler: requirePermission('vendors:delete') }, async (request) => {
    const auth = requireAuth(request)
    const { code } = request.params as { code: string }
    const parsed = deletePayload.safeParse(request.body)
    if (!parsed.success) throw new DomainError('invalid', 'Include the vendor revision you are deleting.')
    return withLockedState(pool, async (state, _, client) => {
      const { index, vendor: before } = vendorAt(state, code, parsed.data.revision)
      const open = openParts(state, code)
      if (open.length) {
        const shown = open.slice(0, 5).map((part) => part.partNo).join(', ')
        throw new DomainError('conflict', `Used on ${open.length} open ${open.length === 1 ? 'part' : 'parts'}: ${shown}${open.length > 5 ? ', …' : ''}. Remove it from those parts or finish their orders first.`)
      }
      const pending = await client.query("select * from workflow_mail_dispatches where vendor_code=$1 and status in ('prepared','sending','failed','uncertain')", [code])
      if (pending.rowCount) throw new DomainError('conflict', 'This vendor has a combined email that is not finished. Resolve it on Get quotation or Order first.')
      const vendor = { ...before, deletedAt: new Date().toISOString(), deletedBy: auth.displayName, revision: parsed.data.revision + 1 }
      const audit = await record(client, state, auth, code, 'Vendor deleted', [{ field: 'status', before: 'Active', after: 'Deleted' }])
      const vendors = [...state.vendors]; vendors[index] = vendor
      return { state: { ...state, vendors, audit }, result: vendor }
    })
  })
}
