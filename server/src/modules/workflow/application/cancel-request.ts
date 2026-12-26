import { randomUUID } from 'node:crypto'
import type pg from 'pg'
import { DomainError } from '../../../shared/domain/errors.js'
import { cleanLine, reasonIssue } from '../../../shared/domain/input-rules.js'
import type { AuthContext } from '../../identity/application/identity-service.js'
import { notify, resolveNotices } from '../../notifications/application/notify.js'
import { handoffs } from '../../notifications/domain/handoffs.js'
import type { Notice } from '../../notifications/domain/notice.js'
import { cancelKindOf, type CancelKind } from './cancellation.js'
import { portionsOf, sentFlowOf, withOrderFlow } from './quality.js'
import { ppcPartView } from './quality-views.js'
import { openRfqRequests, readState, withLockedState, type CancelRequest, type PartRecord, type VendorFlow, type WorkflowState } from './state.js'
import { poId } from './vendor-register.js'

type Queryable = Pick<pg.PoolClient, 'query'>

/** The vendor line of a part the Director can still cancel: a chosen vendor, or a sent PO whose parts are not received. */
export function cancellableFlow(part: PartRecord): VendorFlow | undefined {
  const flow = part.ppc.route === 'Vendor' ? part.ppc.vendor as VendorFlow | undefined : undefined
  return flow?.winningVendorCode && flow.deliveryStatus !== 'Received' ? flow : undefined
}

const vendorNameOf = (state: WorkflowState, code?: string) => String(state.vendors.find((vendor) => vendor.code === code)?.name ?? code)

/** One open request on one part: what it asks to cancel, with which vendor. */
interface OpenRequest { part: PartRecord; flow: VendorFlow; kind: CancelKind; vendorCode: string; request: CancelRequest }

/** Every request PPC has open on the part: the PO or chosen vendor's, then each RFQ withdrawal still possible. */
function openRequestsOf(part: PartRecord): OpenRequest[] {
  const flow = part.ppc.route === 'Vendor' ? part.ppc.vendor as VendorFlow | undefined : undefined
  if (!flow) return []
  const found: OpenRequest[] = []
  // Purchase orders split off the live flow (partial ordering) carry their own request.
  for (const portion of portionsOf(part)) if (portion.cancelRequest && portion.winningVendorCode && portion.deliveryStatus !== 'Received') found.push({ part, flow: portion, kind: 'PO', vendorCode: portion.winningVendorCode, request: portion.cancelRequest })
  const chosen = cancellableFlow(part)
  if (chosen?.cancelRequest) found.push({ part, flow, kind: flow.orderSentAt ? 'PO' : 'Winner', vendorCode: flow.winningVendorCode!, request: chosen.cancelRequest })
  for (const [vendorCode, request] of Object.entries(openRfqRequests(flow, flow.rfqCancelRequests) ?? {})) found.push({ part, flow, kind: 'RFQ', vendorCode, request })
  return found
}

/** The part's open request about a PO or chosen vendor (not an RFQ): the named PO's, else the first one open. */
export function openOrderRequestOf(part: PartRecord, poNumber?: string) {
  return openRequestsOf(part).find((item) => item.kind !== 'RFQ' && (!poNumber || item.flow.poNumber === poNumber))
}

/** Parts asked about together share one notice; an older request without an id has its own per part. */
const keyOf = ({ part, kind, vendorCode, request }: OpenRequest) => `cancel-requested:${request.id ?? (kind === 'RFQ' ? `${part.id}:${vendorCode}` : part.id)}`

/**
 * The Director's notices for PPC's open requests on Active orders, one per request (the parts asked about
 * together). A PO or RFQ request opens its document in the Director's register; a chosen vendor's, the order page.
 */
export function cancelRequestNotices(state: WorkflowState): Notice[] {
  const groups = new Map<string, OpenRequest[]>()
  for (const part of state.parts) {
    if (!state.machines.some((item) => item.code === part.machineCode && item.status === 'Active')) continue
    for (const open of openRequestsOf(part)) groups.set(keyOf(open), [...groups.get(keyOf(open)) ?? [], open])
  }
  return [...groups].map(([key, items]) => {
    const [first] = items
    const machine = state.machines.find((item) => item.code === first.part.machineCode)!
    const link = first.kind === 'PO' ? `/director/po-register?doc=${encodeURIComponent(poId(machine.code, first.flow))}`
      : first.kind === 'RFQ' ? `/director/rfq-register?doc=${encodeURIComponent(`rfq:${machine.code}:${first.vendorCode}`)}`
        : `/director/projects/${machine.code}?line=${first.part.id}`
    return handoffs.cancelRequested(machine, { key, link, kind: first.kind, vendorName: vendorNameOf(state, first.vendorCode), poNumber: first.flow.poNumber, partNos: items.map((item) => item.part.partNo) }, first.request)
  })
}

/**
 * After a change to requests, the Director's notices follow at once: a request with no part left is resolved,
 * one whose parts changed gets its text updated, and a new one is raised.
 */
export async function syncRequestNotices(db: Queryable, before: WorkflowState, after: WorkflowState) {
  const old = new Map(cancelRequestNotices(before).map((notice) => [notice.dedupeKey!, notice]))
  const now = new Map(cancelRequestNotices(after).map((notice) => [notice.dedupeKey!, notice]))
  for (const key of old.keys()) if (!now.has(key)) await resolveNotices(db, key)
  for (const [key, notice] of now) {
    const was = old.get(key)
    if (!was || was.title !== notice.title || was.body !== notice.body) await notify(db, notice, { refresh: true })
  }
}

/** `poNumber` names the purchase order when a part has several with the vendor (partial ordering). */
export interface RequestInput { machineCode: string; kind: CancelKind; vendorCode: string; poNumber?: string; lines: { partId: string; revision: number }[]; reason: string }

/**
 * PPC can't cancel vendor work itself, so it asks the Director: to cancel a purchase order or a chosen vendor, or to
 * withdraw one vendor's RFQ, for the parts it picked, with one reason in words (stored cleaned). Only an Active
 * order's open lines can be asked about. Each request stays until the Director cancels or declines it, or it can
 * no longer be cancelled (received, ordered elsewhere).
 */
export async function requestCancellations(pool: pg.Pool, auth: AuthContext, input: RequestInput) {
  const problem = reasonIssue(input.reason)
  if (problem) throw new DomainError('invalid', problem)
  if (!input.lines.length) throw new DomainError('invalid', 'Choose at least one part.')
  if (new Set(input.lines.map((line) => line.partId)).size !== input.lines.length) throw new DomainError('invalid', 'Each part may be listed once.')
  const reason = cleanLine(input.reason)
  return withLockedState(pool, async (state, _, client) => {
    if (!state.machines.some((machine) => machine.code === input.machineCode && machine.status === 'Active')) throw new DomainError('conflict', 'Only an active order\'s vendor lines can be cancelled.')
    const at = new Date().toISOString()
    const request: CancelRequest = { id: randomUUID(), at, by: auth.displayName, byId: auth.userId, reason }
    const parts = [...state.parts]
    const events: Record<string, unknown>[] = []
    const poNumbers = new Set<string>()
    const changed: PartRecord[] = []
    for (const line of input.lines) {
      const index = parts.findIndex((part) => part.id === line.partId && part.machineCode === input.machineCode)
      const before = parts[index]
      if (!before) throw new DomainError('not_found', 'Part not found on this order.')
      if ((before.revision ?? 0) !== line.revision) throw new DomainError('conflict', `${before.partNo} changed after you opened it. Refresh the list.`)
      const live = before.ppc.route === 'Vendor' ? before.ppc.vendor as VendorFlow | undefined : undefined
      const flow = input.kind === 'PO' ? sentFlowOf(before, input.vendorCode, input.poNumber) : live
      if (!flow || cancelKindOf(flow, input.vendorCode) !== input.kind || (input.kind === 'Winner' && !cancellableFlow(before))) {
        throw new DomainError('conflict', input.kind === 'RFQ' ? `${before.partNo}: the RFQ to ${vendorNameOf(state, input.vendorCode)} is no longer open.` : `${before.partNo} has no chosen vendor or open purchase order to cancel.`)
      }
      const asked = input.kind === 'RFQ' ? openRfqRequests(flow, flow.rfqCancelRequests)?.[input.vendorCode] : flow.cancelRequest
      if (asked) throw new DomainError('conflict', input.kind === 'RFQ' ? `Withdrawal of the RFQ for ${before.partNo} was already requested.` : `Cancellation of ${before.partNo} was already requested.`)
      if (input.kind === 'PO') poNumbers.add(flow.poNumber ?? flow.orderSentAt!)
      const vendor: VendorFlow = input.kind === 'RFQ'
        ? { ...flow, rfqCancelRequests: { ...openRfqRequests(flow, flow.rfqCancelRequests), [input.vendorCode]: request } }
        : { ...flow, cancelRequest: request }
      const after: PartRecord = { ...withOrderFlow(before, flow, vendor), revision: (before.revision ?? 0) + 1 }
      parts[index] = after
      changed.push(after)
      const what = input.kind === 'RFQ' ? 'RFQ withdrawal request' : 'Cancellation request'
      const changes = [{ field: what, before: '', after: [vendorNameOf(state, input.vendorCode), input.kind === 'PO' ? flow.poNumber : undefined].filter(Boolean).join(' · ') }]
      const event = { id: randomUUID(), partId: before.id, machineCode: input.machineCode, actor: auth.displayName, actorId: auth.userId, role: 'PPC', at, reason, changes }
      events.push(event)
      await client.query('insert into workflow_events(id, part_id, actor_id, actor_name, role, reason, changes, created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, before.id, auth.userId, auth.displayName, event.role, reason, JSON.stringify(changes), at])
    }
    if (poNumbers.size > 1) throw new DomainError('invalid', 'Ask about one purchase order at a time.')
    const next = { ...state, parts }
    await syncRequestNotices(client, state, next)
    return { state: { ...next, audit: [...events, ...state.audit] }, result: { parts: changed.map(ppcPartView), events } }
  })
}

/** The single part's request from its drawer: the chosen vendor, or its sent purchase order. */
export async function requestCancellation(pool: pg.Pool, auth: AuthContext, partId: string, input: { reason: string; revision: number }) {
  // The kind is read first; the revision check inside the lock refuses a part that changed meanwhile.
  const { state } = await readState(pool)
  const part = state.parts.find((item) => item.id === partId)
  if (!part) throw new DomainError('not_found', 'Part not found.')
  const flow = cancellableFlow(part)
  if (!flow) throw new DomainError('conflict', `${part.partNo} has no chosen vendor or open purchase order to cancel.`)
  const result = await requestCancellations(pool, auth, { machineCode: part.machineCode, kind: flow.orderSentAt ? 'PO' : 'Winner', vendorCode: flow.winningVendorCode!, lines: [{ partId, revision: input.revision }], reason: input.reason })
  return { part: result.parts[0], event: result.events[0] }
}

/**
 * The Director declines PPC's request for these parts: the vendor work stays. A PO or chosen vendor's request
 * comes off the part; an RFQ request, off that vendor only. Pure; the caller persists and notifies.
 */
export function declineRequests(state: WorkflowState, machineCode: string, input: { kind: CancelKind; vendorCode: string; poNumber?: string; partIds: string[] }) {
  const parts = [...state.parts]
  const declined: { part: PartRecord; request: CancelRequest }[] = []
  for (const partId of input.partIds) {
    const index = parts.findIndex((item) => item.id === partId && item.machineCode === machineCode)
    const part = parts[index]
    if (!part) throw new DomainError('not_found', 'Part not found on this order.')
    const flow = part.ppc.route === 'Vendor' ? part.ppc.vendor as VendorFlow | undefined : undefined
    const open = flow ? openRequestsOf(part).find((item) => item.vendorCode === input.vendorCode && (input.kind === 'RFQ' ? item.kind === 'RFQ' : item.kind !== 'RFQ') && (!input.poNumber || input.kind === 'RFQ' || item.flow.poNumber === input.poNumber)) : undefined
    if (!flow || !open) throw new DomainError('conflict', `There is no open cancellation request on ${part.partNo}.`)
    let vendor: VendorFlow
    if (input.kind === 'RFQ') {
      const { rfqCancelRequests, ...rest } = flow
      const left = Object.fromEntries(Object.entries(rfqCancelRequests ?? {}).filter(([code]) => code !== input.vendorCode))
      vendor = Object.keys(left).length ? { ...rest, rfqCancelRequests: left } : rest
    } else {
      const { cancelRequest: _request, ...rest } = open.flow
      vendor = rest
    }
    parts[index] = { ...withOrderFlow(part, input.kind === 'RFQ' ? flow : open.flow, vendor), revision: (part.revision ?? 0) + 1 }
    declined.push({ part, request: open.request })
  }
  return { state: { ...state, parts }, declined }
}
