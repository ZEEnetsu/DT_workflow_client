import { parseOrderKey } from '../../../shared/domain/orders.js'
import { modelOf, serialLabel } from './models.js'
import { clientTag } from './projects.js'
import { openHold } from './order-status.js'
import type { MachineRecord, WorkflowState } from './state.js'

/**
 * A batch is one order of a model and the machines it builds (3-BPM5069 – 5-BPM5069). Every picker lists
 * batches the same way: first serial, model, name and machine count, with the client's company or Internal.
 */
export interface BatchSummary {
  code: string; name: string; status: MachineRecord['status']; modelCode: string; orderNo: number
  firstSerial: string; serialNames: string[]; machineCount: number
  /** When the order was published (created, until then): the newest batches lead every picker. */
  since?: string
  company?: string; internal?: true
  /** On hold: since when and why, so every team sees what the order waits for. */
  hold?: { since: string; reason: string }
}

export function batchSummary(state: WorkflowState, order: MachineRecord): BatchSummary {
  const parsed = parseOrderKey(order.code)
  const modelCode = order.modelCode ?? parsed.model
  const prefix = modelOf(state, modelCode)?.serialPrefix
  const serialNames = [...(order.serials ?? [1])].sort((a, b) => a - b).map((serial) => prefix ? serialLabel(prefix, modelCode, serial) : `Machine ${serial}`)
  const since = order.publishedAt ?? order.createdAt
  const hold = openHold(order)
  return {
    code: order.code, name: order.name, status: order.status, modelCode, orderNo: order.orderNo ?? parsed.orderNo,
    firstSerial: serialNames[0], serialNames, machineCount: serialNames.length, ...(since ? { since } : {}), ...clientTag(order),
    ...(hold && order.status === 'On hold' ? { hold: { since: hold.at, reason: hold.reason } } : {}),
  }
}

/** Newest first: by `since`, then model code, then order number, all descending. Batches without a date go last. */
export function compareBatches(a: Pick<BatchSummary, 'since' | 'modelCode' | 'orderNo'>, b: Pick<BatchSummary, 'since' | 'modelCode' | 'orderNo'>) {
  if (a.since !== b.since) {
    if (!a.since) return 1
    if (!b.since) return -1
    return a.since < b.since ? 1 : -1
  }
  return b.modelCode.localeCompare(a.modelCode) || b.orderNo - a.orderNo
}

export const batchesOf = (state: WorkflowState, keep: (order: MachineRecord) => boolean) =>
  state.machines.filter(keep).map((order) => batchSummary(state, order)).sort(compareBatches)
