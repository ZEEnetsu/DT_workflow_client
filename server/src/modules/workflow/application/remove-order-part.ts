import { randomUUID } from 'node:crypto'
import type pg from 'pg'
import { DomainError } from '../../../shared/domain/errors.js'
import { orderLabel } from '../../../shared/domain/orders.js'
import type { AuthContext } from '../../identity/application/identity-service.js'
import { copyDataLock } from './design.js'
import { ordersOf } from './models.js'
import { withLockedState, type DesignPart, type WorkflowState } from './state.js'

export function orderRemovalOptions(state: WorkflowState, design: DesignPart) {
  return ordersOf(state, design.modelCode).filter((order) => order.status !== 'Completed' && order.status !== 'Deleted').map((order) => {
    const copy = state.parts.find((part) => part.machineCode === order.code && part.designId === design.id)
    const assembly = design.partNo.split('-')[1]
    const built = Object.values(state.assemblyBuilds ?? {}).some((item) => item.machineCode === order.code && item.assemblyCode === assembly)
    return { code: order.code, status: order.status, partRevision: copy?.revision ?? 0,
      blockedReason: !copy ? 'This part is already absent from this order.' : built ? 'This assembly has build history.' : copyDataLock(state, copy) }
  })
}

export async function removeOrderPart(pool: pg.Pool, auth: AuthContext, modelCode: string, orderCode: string, designId: string,
  expected: { revision: number; partRevision: number }) {
  if (!auth.permissions.includes('parts.design:write')) throw new DomainError('forbidden', 'Missing permission: parts.design:write.')
  return withLockedState(pool, async (state, _version, client) => {
    const design = (state.designParts ?? []).find((item) => item.id === designId && item.modelCode === modelCode && item.kind === 'MFG')
    if (!design) throw new DomainError('not_found', 'Model part not found.')
    const choice = orderRemovalOptions(state, design).find((item) => item.code === orderCode)
    if (!choice) throw new DomainError('not_found', 'Choose an open order of this model.')
    const copy = state.parts.find((part) => part.machineCode === orderCode && part.designId === designId)
    if (!copy) throw new DomainError('conflict', 'This part was already removed from this order. Refresh the list.')
    if (design.revision !== expected.revision || copy.revision !== expected.partRevision)
      throw new DomainError('conflict', 'This part changed after you opened it. Refresh and review the order again.')
    if (choice.blockedReason) throw new DomainError('conflict', choice.blockedReason)
    // A send being prepared or resolved uncertainly must finish before the part can be removed.
    for (const kind of ['RFQ', 'ORDER']) {
      const rows = await client.query<{ machine_code: string; status: string; data: { lines?: { partId?: string }[] } }>('select * from workflow_mail_dispatches where kind=$1', [kind])
      if (rows.rows.some((row) => row.machine_code === orderCode && ['prepared', 'sending', 'uncertain'].includes(row.status)
        && row.data?.lines?.some((line) => line.partId === copy.id)))
        throw new DomainError('conflict', 'An RFQ or PO for this part is still being sent. Wait for its result before removing it.')
    }
    const prefix = `${copy.id}/`
    const machineJobs = Object.fromEntries(Object.entries(state.machineJobs ?? {}).filter(([key]) => !key.startsWith(prefix)))
    const machinePriorities = Object.fromEntries(Object.entries(state.machinePriorities ?? {}).map(([id, value]) => [id,
      { ...value, edges: value.edges.filter((edge) => !edge.before.startsWith(prefix) && !edge.after.startsWith(prefix)) }]))
    const operationQueues = { ...state.operationQueues }
    const queue = operationQueues[orderCode]
    if (queue) operationQueues[orderCode] = { ...queue, items: queue.items.filter((item) => item.partId !== copy.id) }
    const omittedDesignParts = { ...state.omittedDesignParts,
      [orderCode]: [...new Set([...(state.omittedDesignParts?.[orderCode] ?? []), designId])] }
    const at = new Date().toISOString()
    const changes = [{ field: 'Part removed from order', before: `${design.partNo} on ${orderLabel(orderCode)}`, after: null }]
    const event = { id: randomUUID(), partId: design.id, modelCode, orderCode, actor: auth.displayName, actorId: auth.userId,
      role: 'Designer', at, reason: '', changes }
    await client.query('insert into workflow_events(id, part_id, actor_id, actor_name, role, reason, changes, created_at) values($1,$2,$3,$4,$5,$6,$7,$8)',
      [event.id, design.id, auth.userId, auth.displayName, event.role, '', JSON.stringify(changes), at])
    const next: WorkflowState = { ...state, parts: state.parts.filter((part) => part.id !== copy.id), omittedDesignParts,
      machineJobs, machinePriorities, operationQueues, audit: [event, ...state.audit] }
    return { state: next, result: { orderCode, partNo: design.partNo, removed: true } }
  })
}
