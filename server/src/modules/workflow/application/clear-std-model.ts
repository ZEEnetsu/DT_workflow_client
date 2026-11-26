import { DomainError } from '../../../shared/domain/errors.js'
import { modelCodeOf } from '../../../shared/domain/orders.js'
import type { WorkflowState } from './state.js'

/** Live STD sheets belong to orders; the catalog and audit history belong to the model. */
export function inspectStdModel(state: WorkflowState, modelCode: string) {
  const orders = state.machines.filter((machine) => (machine.modelCode ?? modelCodeOf(machine.code)) === modelCode)
  if (!orders.length) throw new DomainError('not_found', `Machine model ${modelCode} does not exist.`)
  const codes = new Set(orders.map((order) => order.code))
  const lines = (state.stdLines ?? []).filter((line) => codes.has(line.orderCode))
  const ids = new Set(lines.map((line) => line.id))
  const dispatches = (state.stdDispatches ?? []).filter((dispatch) => ids.has(dispatch.lineId) || (dispatch.lineIds ?? []).some((id) => ids.has(id)))
  const imported = new Set(state.stdImportedOrders ?? [])
  return {
    codes,
    lines,
    pendingMail: dispatches.some((dispatch) => dispatch.status === 'sending' || dispatch.status === 'uncertain'),
    purchasingHistory: dispatches.length > 0 || lines.some((line) => !!line.poSentAt || !!line.receipts?.length),
    orders: orders.map((order) => ({ code: order.code, name: order.name, rows: lines.filter((line) => line.orderCode === order.code).length, imported: imported.has(order.code) })),
  }
}

export function assertStdModelClearAllowed(inspection: ReturnType<typeof inspectStdModel>, legacyStatuses: string[], force: boolean) {
  if (inspection.pendingMail || legacyStatuses.some((status) => ['prepared', 'sending', 'uncertain'].includes(status))) {
    throw new DomainError('conflict', 'STD vendor mail is pending. Reconcile it before clearing the model.')
  }
  if (!force && (inspection.purchasingHistory || legacyStatuses.length)) {
    throw new DomainError('conflict', 'STD purchasing or vendor-mail history exists. No data changed. Rerun with --force after reviewing the backup.')
  }
}

export function clearStdModel(state: WorkflowState, codes: Set<string>): WorkflowState {
  return {
    ...state,
    stdLines: (state.stdLines ?? []).filter((line) => !codes.has(line.orderCode)),
    stdImportedOrders: (state.stdImportedOrders ?? []).filter((code) => !codes.has(code)),
  }
}
