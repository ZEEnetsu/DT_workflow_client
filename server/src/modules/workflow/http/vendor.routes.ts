import { randomUUID } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { DomainError } from '../../../shared/domain/errors.js'
import type { AuthContext } from '../../identity/application/identity-service.js'
import { requireAuth, requirePermission } from '../../identity/http/auth-plugin.js'
import { readState, vendorActive, withLockedState, type PartRecord, type VendorFlow, type WorkflowState } from '../application/state.js'
import { isPublished } from '../application/order-status.js'
import { deliveryStage, effectiveDue, flowQty, orderQuantity, portionsOf, requiredPieces, type ArchivedOrder, vendorHistoryOf } from '../application/quality.js'
import { istDay } from '../../notifications/domain/time.js'
import { withoutPdfDownloads } from '../application/pdf-access.js'
import { partPriority } from '../application/models.js'
import { historyValue, vendorAttributes } from '../application/vendor-fields.js'
import { cleanEmail, cleanLine, emailIssue, hasHidden, LIMITS, phoneIssue } from '../../../shared/domain/input-rules.js'
import { gstin, issuesText, line, phone, text } from '../../../shared/domain/input-schemas.js'

/** A field the form cannot send blank, checked like its optional form once filled in. */
const required = (label: string, issue: (value: string) => string | undefined, clean: (value: string) => string) => z.string()
  .superRefine((value, context) => { const message = clean(value) || hasHidden(value) ? issue(value) : `${label} is required.`; if (message) context.addIssue({ code: 'custom', message }) })
  .transform(clean)
// Vendors receive RFQs and purchase orders by email, so every vendor has one.
const details = {
  name: line('Company name', { min: 2 }), email: required('Email', (value) => emailIssue(value), cleanEmail),
  phone: required('Phone number', (value) => phoneIssue(value), cleanLine),
  gstNumber: gstin().default(''), city: line('City', { max: LIMITS.shortText }).default(''), address: text('Address').default(''),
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
const editPayload = z.object({ ...details, phone: phone(), revision: z.number().int().nonnegative() }).strict()
const deletePayload = z.object({ revision: z.number().int().nonnegative() }).strict()

type Change = { field: string; before: unknown; after: unknown }
const directorVendorAccess = (auth: AuthContext) => auth.permissions.includes('vendors:delete')
const canEditVendor = (auth: AuthContext, vendor: Record<string, unknown>) =>
  auth.permissions.includes('vendors:write') && !vendor.deletedAt && (directorVendorAccess(auth) || vendor.createdByRole === 'purchase')
const visibleVendor = (auth: AuthContext, vendor: Record<string, unknown>) => ({ ...vendor, revision: vendor.revision ?? 0, canEdit: canEditVendor(auth, vendor) })
async function record(client: pg.PoolClient, state: WorkflowState, auth: AuthContext, code: string, reason: string, changes: Change[]) {
  const event = { id: randomUUID(), partId: null, vendorCode: code, actor: auth.displayName, actorId: auth.userId, role: directorVendorAccess(auth) ? 'Director' : 'Purchase Major', at: new Date().toISOString(), reason, changes }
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

/** Each active vendor has its own email (compared ignoring case); a deleted vendor's email may be reused. */
function emailTaken(state: WorkflowState, email: string, own?: string) {
  const wanted = email.trim().toLowerCase()
  const other = state.vendors.find((vendor) => vendor.code !== own && vendorActive(vendor) && String(vendor.email ?? '').trim().toLowerCase() === wanted)
  return other ? `This email is already used by ${String(other.name)} (${String(other.code)}). Each vendor needs its own email.` : undefined
}

function vendorAt(state: WorkflowState, code: string, revision: number) {
  const index = state.vendors.findIndex((vendor) => vendor.code === code)
  if (index < 0) throw new DomainError('not_found', 'Vendor not found.')
  const vendor = state.vendors[index]
  if (!vendorActive(vendor)) throw new DomainError('conflict', 'This vendor was deleted.')
  if ((Number(vendor.revision) || 0) !== revision) throw new DomainError('conflict', 'Vendor changed after you opened it. Refresh the directory.')
  return { index, vendor }
}

interface QuoteFlow {
  sourcing?: 'RFQ' | 'Direct'; selectedVendorCodes?: string[]; rfqSentTo?: Record<string, string>
  quotes?: { vendorCode: string; price: string; expectedDate: string }[]; winningVendorCode?: string; winnerChosenAt?: string
  poNumber?: string; orderSentAt?: string; deliveryStatus?: string; revisedDate?: string; receivedDate?: string; orderQty?: number
}

/**
 * One row of a vendor's activity on one order of a part. `key` is unique per row: the part ID for
 * its current order, `partId:poNumber` for an order a re-order archived (`partId:archivedAt` when
 * this vendor did not win it, so a competitor's PO number is never shown). A sent order carries its
 * receiving stage on `today` (Ordered, Delayed or Received), its due day (PPC's revised day when there is
 * one) and the day it was received. `cancelled` marks the vendor whose order or RFQ the Director cancelled;
 * the other vendors of that archived order read as not selected.
 */
function activity(code: string, part: PartRecord, machineName: string, flow: QuoteFlow, quantity: number, today: string, archived?: ArchivedOrder) {
  const quote = flow.quotes?.find((item) => item.vendorCode === code)
  const won = flow.winningVendorCode === code
  if (!flow.selectedVendorCodes?.includes(code) && !flow.rfqSentTo?.[code] && !quote && !won) return []
  const key = archived ? `${part.id}:${won && flow.poNumber ? flow.poNumber : archived.archivedAt}` : won && flow.poNumber ? `${part.id}:${flow.poNumber}` : part.id
  return [{
    key, partId: part.id, machineCode: part.machineCode, machineName, partNo: part.partNo, partName: part.partName,
    assemblyName: part.assemblyName, quantity, priority: partPriority(part), sourcing: flow.sourcing ?? 'RFQ',
    ...(flow.rfqSentTo?.[code] ? { rfqSentAt: flow.rfqSentTo[code] } : {}),
    ...(quote && (quote.price || quote.expectedDate) ? { quote: { price: quote.price, expectedDate: quote.expectedDate } } : {}),
    winner: won, otherWinner: !!flow.winningVendorCode && !won,
    ...(won ? { winnerChosenAt: flow.winnerChosenAt, poNumber: flow.poNumber, orderSentAt: flow.orderSentAt } : {}),
    ...(won && flow.orderSentAt ? { deliveryStage: deliveryStage(flow as VendorFlow, today), dueDate: effectiveDue(flow), revisedDate: flow.revisedDate, receivedDate: flow.receivedDate } : {}),
    ...(archived ? { archived: true, archivedAt: archived.archivedAt, archiveReason: archived.reason, ...(archived.cancellation?.vendorCode === code ? { cancelled: true } : {}) } : {}),
  }]
}

/**
 * Everything one vendor did across the published projects, one row per order of a part: asked,
 * quoted, chosen, ordered and received. Orders a Quality re-order replaced stay in the history with
 * the quantity they covered. Only this vendor's quote is shown, never its competitors'.
 */
export function vendorProfile(state: WorkflowState, code: string, today = istDay(new Date())) {
  const vendor = state.vendors.find((item) => item.code === code)
  if (!vendor) throw new DomainError('not_found', 'Vendor not found.')
  const machines = new Map(state.machines.filter(isPublished).map((machine) => [machine.code, machine]))
  const parts = state.parts.flatMap((part) => {
    const machine = machines.get(part.machineCode)
    const flow = part.ppc.route === 'Vendor' ? part.ppc.vendor as QuoteFlow | undefined : undefined
    if (!machine) return []
    // Archived orders stay on the vendor's record whatever route the part took after them (In-house after a cancel).
    const earlier = vendorHistoryOf(part).flatMap((order) => activity(code, part, machine.name, order.flow, order.flow.orderQty ?? requiredPieces(part), today, order))
    // Purchase orders split off the live flow (partial ordering) are rows of their own.
    const portions = portionsOf(part).flatMap((order) => activity(code, part, machine.name, order, flowQty(part, order), today))
    return [...earlier, ...portions, ...(flow ? activity(code, part, machine.name, flow, orderQuantity(part), today) : [])]
  }).sort((a, b) => String(b.orderSentAt ?? b.rfqSentAt ?? '').localeCompare(String(a.orderSentAt ?? a.rfqSentAt ?? '')))
  // The rendered HTML is for the vendor's inbox; the page shows the structured record.
  const emails = state.emails.filter((email) => email.vendorCode === code).map(({ html: _html, ...email }) => email)
  return { vendor: { ...vendor, revision: vendor.revision ?? 0 }, parts, emails }
}

export const vendorRoutes: FastifyPluginAsync<{ pool: pg.Pool }> = async (app, { pool }) => {
  // Purchase sees directory details only; PPC and the Director retain their MFG activity view.
  app.get('/vendors/:code/profile', { preHandler: requirePermission('vendors:read') }, async (request) => {
    const auth = requireAuth(request)
    const { code } = request.params as { code: string }
    const { state } = await readState(pool)
    if (!auth.permissions.includes('parts:read') && !auth.permissions.includes('projects:read')) {
      const vendor = state.vendors.find((item) => item.code === code)
      if (!vendor) throw new DomainError('not_found', 'Vendor not found.')
      return { vendor: visibleVendor(auth, vendor), parts: [], emails: [], history: [] }
    }
    const profile = vendorProfile(state, code)
    const history = directorVendorAccess(auth) ? state.audit.filter((event) => event.vendorCode === code) : []
    return withoutPdfDownloads({ ...profile, vendor: visibleVendor(auth, profile.vendor), history }, auth)
  })

  app.get('/vendors', { preHandler: requirePermission('vendors:read') }, async (request) => {
    const { state } = await readState(pool)
    const auth = requireAuth(request)
    return { vendors: state.vendors.map((vendor) => visibleVendor(auth, vendor)), history: directorVendorAccess(auth) ? state.audit.filter((event) => typeof event.vendorCode === 'string') : [] }
  })

  app.post('/vendors', { preHandler: requirePermission('vendors:create') }, async (request) => {
    const auth = requireAuth(request)
    const parsed = createPayload.safeParse(request.body)
    if (!parsed.success) throw new DomainError('invalid', issuesText(parsed.error))
    return withLockedState(pool, async (state, _, client) => {
      const taken = emailTaken(state, parsed.data.email)
      if (taken) throw new DomainError('conflict', taken)
      // Deleted vendors keep their codes, so a code is never handed out twice.
      const largest = Math.max(0, ...state.vendors.map((vendor) => /^VEN-\d+$/.test(String(vendor.code)) ? Number(String(vendor.code).slice(4)) : 0))
      const code = `VEN-${String(largest + 1).padStart(3, '0')}`
      const vendor = { ...parsed.data, code, revision: 1, createdByRole: directorVendorAccess(auth) ? 'director' : 'purchase' }
      const audit = await record(client, state, auth, code, 'Vendor created', Object.entries(parsed.data).filter(([, after]) => !blank(after)).map(([field, after]) => ({ field, before: null, after: historyValue(after) })))
      return { state: { ...state, vendors: [...state.vendors, vendor], audit }, result: visibleVendor(auth, vendor) }
    })
  })

  app.patch('/vendors/:code', { preHandler: requirePermission('vendors:write') }, async (request) => {
    const auth = requireAuth(request)
    const { code } = request.params as { code: string }
    const parsed = editPayload.safeParse(request.body)
    if (!parsed.success) throw new DomainError('invalid', issuesText(parsed.error))
    const { revision, ...next } = parsed.data
    return withLockedState(pool, async (state, _, client) => {
      const { index, vendor: before } = vendorAt(state, code, revision)
      if (!canEditVendor(auth, before)) throw new DomainError('forbidden', 'Purchase Major can edit only vendors added by Purchase Major.')
      // Checked when the email changes, so vendors that shared one before this rule can still be edited.
      const taken = next.email.toLowerCase() !== String(before.email ?? '').trim().toLowerCase() ? emailTaken(state, next.email, code) : undefined
      if (taken) throw new DomainError('conflict', taken)
      const changes = FIELDS.filter((field) => !same(before[field], next[field])).map((field) => ({ field, before: historyValue(before[field]), after: historyValue(next[field]) }))
      if (!changes.length) return { state, result: visibleVendor(auth, before) }
      const vendor = { ...before, ...next, revision: revision + 1 }
      const audit = await record(client, state, auth, code, 'Vendor edited', changes)
      const vendors = [...state.vendors]; vendors[index] = vendor
      return { state: { ...state, vendors, audit }, result: visibleVendor(auth, vendor) }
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
