import { planRows } from './operation-queue'
import { daysBetween, validDay } from './days'
import { partStatus } from './model'
import { returnProgress, returnsBadge, type QualityTone, type ReturnTab } from './quality'
import { effectiveDue, pendingPieces } from './receiving'
import type { AppState, ArchivedOrder, Cancellation, Part } from './types'

// PPC by lifecycle stage: Plan → Source → Receive → Quality. This file holds the Receive stage's rules
// (receiving vendor orders and in-house raw material) and the sidebar's counts for every stage.

/** Drawing-ready MFG parts of one machine: what every PPC sheet works on. */
export const ppcParts = (parts: readonly Part[], machineCode: string) =>
  parts.filter((part) => part.machineCode === machineCode && part.kind === 'MFG' && !!part.drawing)

// ---- Receiving ----

/** "Due soon" reaches this many days ahead. */
export const DUE_SOON_DAYS = 3

export interface DeliveryState {
  /** The day the order is due: PPC's revised day, else the winning quote's delivery date. */
  due?: string
  /** Days from today to `due`; negative once it has passed. */
  days?: number
  received: boolean
  /** Delayed: not received by the end of the due day. */
  late: boolean
  dueSoon: boolean
}

/** Where a sent order stands against its due day. Delayed is the server's overdue rule: the day has passed (India days). */
export function deliveryState(part: Part, today: string): DeliveryState {
  const flow = part.ppc.vendor
  const received = flow?.deliveryStatus === 'Received'
  const due = flow ? effectiveDue(flow) : undefined
  const days = due ? daysBetween(today, due) : undefined
  return {
    due, days, received,
    late: !!flow && !received && !!due && today > due,
    dueSoon: !received && days !== undefined && days >= 0 && days <= DUE_SOON_DAYS,
  }
}

/** Vendor parts whose purchase order went out, re-orders included: the Receiving sheet. */
export const isDeliveryRow = (part: Part) => part.ppc.route === 'Vendor' && !!part.ppc.vendor?.orderSentAt

export type DeliveryTab = 'open' | 'late' | 'soon' | 'received' | 'all'
export const DELIVERY_TABS: readonly DeliveryTab[] = ['open', 'late', 'soon', 'received', 'all']
export const DELIVERY_TAB_LABEL: Record<DeliveryTab, string> = { open: 'Open', late: 'Delayed', soon: `Due in ${DUE_SOON_DAYS} days`, received: 'Received', all: 'All' }
export function inDeliveryTab(state: DeliveryState, tab: DeliveryTab) {
  if (tab === 'all') return true
  if (tab === 'received') return state.received
  if (tab === 'open') return !state.received
  return tab === 'late' ? state.late : state.dueSoon
}

export interface PoGroup {
  key: string
  poNumber?: string
  vendorCode?: string
  sentAt?: string
  /** The earliest due day still open, or the earliest of all once everything arrived. */
  due?: string
  days?: number
  late: boolean
  received: number
  receivedPieces: number
  orderedPieces: number
  parts: Part[]
}

/** Sent orders grouped by purchase order (one combined PO per vendor): delayed first, then by due day. */
export function poGroups(parts: readonly Part[], today: string): PoGroup[] {
  const groups = new Map<string, Part[]>()
  for (const part of parts) {
    const flow = part.ppc.vendor!
    const key = flow.poNumber ?? `${flow.winningVendorCode ?? '—'}:${flow.orderSentAt}`
    groups.set(key, [...groups.get(key) ?? [], part])
  }
  return [...groups].map(([key, members]): PoGroup => {
    const states = members.map((part) => deliveryState(part, today))
    const open = states.filter((state) => !state.received && state.due)
    const days = (open.length ? open : states.filter((state) => state.due)).map((state) => state.days!).sort((a, b) => a - b)[0]
    const flow = members[0].ppc.vendor!
    return {
      key, poNumber: flow.poNumber, vendorCode: flow.winningVendorCode, sentAt: flow.orderSentAt,
      due: states.find((state) => state.days === days)?.due, days,
      late: states.some((state) => state.late), received: states.filter((state) => state.received).length,
      receivedPieces: members.reduce((total, part) => total + (part.ppc.vendor?.orderQty ?? part.quantity * (part.units ?? 1)) - pendingPieces(part), 0),
      orderedPieces: members.reduce((total, part) => total + (part.ppc.vendor?.orderQty ?? part.quantity * (part.units ?? 1)), 0),
      parts: [...members].sort((a, b) => a.partNo.localeCompare(b.partNo)),
    }
  }).sort((a, b) => Number(b.late) - Number(a.late)
    || Number(a.received === a.parts.length) - Number(b.received === b.parts.length)
    || (a.days ?? Number.MAX_SAFE_INTEGER) - (b.days ?? Number.MAX_SAFE_INTEGER)
    || a.key.localeCompare(b.key))
}

/** A purchase order the Director cancelled, kept on its part's history; `key` is unique per part and archive. */
export interface CancelledOrder { key: string; part: Part; order: ArchivedOrder; cancellation: Cancellation }

/** Purchase orders the Director cancelled on the machine's parts, newest first, whatever route each part took next. */
export function cancelledOrders(parts: readonly Part[], machineCode: string): CancelledOrder[] {
  return ppcParts(parts, machineCode)
    .flatMap((part) => (part.ppc.vendorHistory ?? []).flatMap((order) => order.cancellation?.kind === 'PO'
      ? [{ key: `${part.id}:${order.archivedAt}`, part, order, cancellation: order.cancellation }]
      : []))
    .sort((a, b) => b.order.archivedAt.localeCompare(a.order.archivedAt) || a.part.partNo.localeCompare(b.part.partNo))
}

// ---- In-house receiving ----

export interface MachiningState {
  expected?: string
  /** Days from today to the expected material day; negative once it has passed. */
  days?: number
  toOrder: boolean
  awaiting: boolean
  late: boolean
  received: boolean
}

/** Where an in-house part's material stands. Late is the server's rule: ordered and past the expected day. */
export function machiningState(part: Part, today: string): MachiningState {
  const material = part.ppc.material
  const status = material?.status ?? 'Needed'
  const expected = validDay(material?.expectedDate)
  const days = expected ? daysBetween(today, expected) : undefined
  return {
    expected, days,
    toOrder: status === 'Needed',
    awaiting: status === 'Ordered',
    late: status === 'Ordered' && days !== undefined && days < 0,
    received: status === 'Received',
  }
}

export const isMachiningRow = (part: Part) => part.ppc.route === 'In-house'
/** Something PPC has to do: order material or chase late material. */
export const needsMachiningAction = (state: MachiningState) => state.toOrder || state.late

export type MachiningTab = 'order' | 'awaiting' | 'late' | 'received' | 'all'
export const MACHINING_TABS: readonly MachiningTab[] = ['order', 'awaiting', 'late', 'received', 'all']
export const MACHINING_TAB_LABEL: Record<MachiningTab, string> = { order: 'To order', awaiting: 'Awaiting material', late: 'Late material', received: 'Received', all: 'All' }
export function inMachiningTab(state: MachiningState, tab: MachiningTab) {
  if (tab === 'all') return true
  return { order: state.toOrder, awaiting: state.awaiting, late: state.late, received: state.received }[tab]
}

// ---- Status through the whole lifecycle ----

export interface PpcStatus { label: string; tone: QualityTone; /** Quality returns tab, while a return is open. */ returnTab?: ReturnTab }

const orderTone = (part: Part, status: string): QualityTone =>
  status.includes('pending') || status === 'Needs route' || status === 'Material needed' ? 'amber'
    : status === 'Delayed' ? 'red'
    : status === 'Received' || status === 'Mechanist assigned' ? 'green'
    : part.ppc.route === 'Vendor' ? 'purple' : 'blue'

/**
 * Where a part stands, Quality included: an open return first (what PPC follows up), then pieces
 * waiting for inspection, then every piece OK; before Quality, the route and order status.
 */
export function ppcStatus(part: Part): PpcStatus {
  const progress = returnProgress(part)
  if (progress) return { label: progress.status, tone: progress.tone, returnTab: progress.tab }
  const ledger = part.quality?.ledger
  if (ledger && ledger.awaiting > 0) return { label: 'With Quality · to inspect', tone: 'blue' }
  if (ledger && ledger.ok >= ledger.required) return { label: 'All OK', tone: 'green' }
  const label = partStatus(part)
  return { label, tone: orderTone(part, label) }
}

// ---- Sidebar counts ----

export interface PpcCounts { plan: number; operations: number; assign: number; quotations: number; orders: number; receiving: number; machining: number; returns: number }

/**
 * What waits at each stage. Plan, Source and Receive count the selected machine; Quality returns
 * counts every active machine.
 */
export function ppcNavCounts(state: Pick<AppState, 'parts' | 'machines' | 'selectedMachineCode'> & Partial<Pick<AppState, 'machinists' | 'operationQueues'>>, today: string): PpcCounts {
  const parts = ppcParts(state.parts, state.selectedMachineCode)
  const vendorParts = parts.filter((part) => part.ppc.route === 'Vendor' && part.ppc.vendor)
  const active = new Set(state.machines.filter((machine) => machine.status === 'Active').map((machine) => machine.code))
  return {
    plan: parts.filter((part) => part.ppc.route === 'Unassigned').length,
    operations: parts.filter((part) => part.ppc.route === 'In-house' && (!part.ppc.operations?.length || part.ppc.operations.some((step) => !step.hoursPerPiece))).length,
    // Operations in the machinist plan with nobody (or nobody who fits) to do them.
    assign: planRows({ parts: state.parts, machinists: state.machinists, operationQueues: state.operationQueues }, state.selectedMachineCode).filter((row) => row.status === 'Unassigned' || row.status === 'Check machinist').length,
    // Vendor parts still needing an RFQ: no vendors chosen yet, or a chosen vendor not yet emailed.
    quotations: vendorParts.filter(({ ppc: { vendor: flow } }) => !flow!.winningVendorCode && flow!.sourcing !== 'Direct'
      && (!flow!.selectedVendorCodes.length || flow!.selectedVendorCodes.some((code) => !flow!.rfqSentTo?.[code]))).length,
    orders: vendorParts.filter((part) => part.ppc.vendor!.winningVendorCode && !part.ppc.vendor!.orderSentAt).length,
    receiving: parts.filter((part) => isDeliveryRow(part) && deliveryState(part, today).late).length,
    machining: parts.filter((part) => isMachiningRow(part) && needsMachiningAction(machiningState(part, today))).length,
    returns: returnsBadge(state.parts.filter((part) => active.has(part.machineCode))),
  }
}
