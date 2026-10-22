import { randomUUID } from 'node:crypto'
import type pg from 'pg'
import { DomainError } from '../../../shared/domain/errors.js'
import { cleanLine, reasonIssue } from '../../../shared/domain/input-rules.js'
import type { AuthContext } from '../../identity/application/identity-service.js'
import { notify } from '../../notifications/application/notify.js'
import { handoffs } from '../../notifications/domain/handoffs.js'
import { ppcPartView } from './quality-views.js'
import { withLockedState, type PartRecord, type VendorFlow, type WorkflowState } from './state.js'

/** The vendor line of a part the Director can still cancel: a chosen vendor, or a sent PO whose parts are not received. */
export function cancellableFlow(part: PartRecord): VendorFlow | undefined {
  const flow = part.ppc.route === 'Vendor' ? part.ppc.vendor as VendorFlow | undefined : undefined
  return flow?.winningVendorCode && flow.deliveryStatus !== 'Received' ? flow : undefined
}

const vendorNameOf = (state: WorkflowState, code?: string) => String(state.vendors.find((vendor) => vendor.code === code)?.name ?? code)

/** The Director's notice for PPC's open request on `part`, or none once the request or the cancellable line is gone. */
export function cancelRequestNotice(state: WorkflowState, part: PartRecord) {
  const flow = cancellableFlow(part)
  const machine = state.machines.find((item) => item.code === part.machineCode && item.status === 'Active')
  if (!flow?.cancelRequest || !machine) return undefined
  return handoffs.cancelRequested(machine, { partId: part.id, partNo: part.partNo, vendorName: vendorNameOf(state, flow.winningVendorCode), poNumber: flow.poNumber }, flow.cancelRequest)
}

/**
 * PPC can't change a chosen vendor, so it asks the Director to cancel it (or the sent PO), with a reason in
 * words, stored cleaned. Only an Active order's lines can be asked about. The request stays on the line until
 * the Director cancels or dismisses it, or the parts are received.
 */
export async function requestCancellation(pool: pg.Pool, auth: AuthContext, partId: string, input: { reason: string; revision: number }) {
  const problem = reasonIssue(input.reason)
  if (problem) throw new DomainError('invalid', problem)
  const reason = cleanLine(input.reason)
  return withLockedState(pool, async (state, _, client) => {
    const index = state.parts.findIndex((part) => part.id === partId)
    const before = state.parts[index]
    if (!before) throw new DomainError('not_found', 'Part not found.')
    if ((before.revision ?? 0) !== input.revision) throw new DomainError('conflict', `${before.partNo} changed after you opened it. Refresh the list.`)
    if (!state.machines.some((machine) => machine.code === before.machineCode && machine.status === 'Active')) throw new DomainError('conflict', 'Only an active order\'s vendor lines can be cancelled.')
    const flow = cancellableFlow(before)
    if (!flow) throw new DomainError('conflict', `${before.partNo} has no chosen vendor or open purchase order to cancel.`)
    if (flow.cancelRequest) throw new DomainError('conflict', `Cancellation of ${before.partNo} was already requested.`)
    const at = new Date().toISOString()
    const after: PartRecord = { ...before, revision: (before.revision ?? 0) + 1, ppc: { ...before.ppc, vendor: { ...flow, cancelRequest: { at, by: auth.displayName, byId: auth.userId, reason } } } }
    const parts = [...state.parts]
    parts[index] = after
    const next = { ...state, parts }
    const notice = cancelRequestNotice(next, after)!
    const changes = [{ field: 'Cancellation request', before: '', after: [vendorNameOf(state, flow.winningVendorCode), flow.poNumber].filter(Boolean).join(' · ') }]
    const event = { id: randomUUID(), partId, actor: auth.displayName, actorId: auth.userId, role: 'PPC', at, reason, changes }
    await client.query('insert into workflow_events(id, part_id, actor_id, actor_name, role, reason, changes, created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, partId, auth.userId, auth.displayName, event.role, reason, JSON.stringify(changes), at])
    await notify(client, notice, { refresh: true })
    return { state: { ...next, audit: [event, ...state.audit] }, result: { part: ppcPartView(after), event } }
  })
}
