import { dayLabel, daysBetween, istToday, validDay } from './days'
import { deliveryStage, reworkStage } from './receiving'
import { orderFlowsOf, portionsOf } from './model'
import type { DefectCategory, IncomingStage, InspectionLot, Part, PieceLedger, QualityBoard, QualityBoardLot, QualityBoardPart, QualityIncoming, QualityLock, QualityPartStatus, QualityVerdictView, ReturnStatus, ReworkBatch, VendorFlow } from './types'
import type { Batch } from './types'

// Labels and tones for the Quality board. The piece ledger and part status come from the server; this file only maps them.

export const DEFECTS: readonly DefectCategory[] = ['Dimension', 'Surface finish', 'Hardening', 'Material', 'Damage', 'Missing feature', 'Other']
/** Work for Quality first, finished and locked parts last. */
export const QUALITY_STATUSES: readonly QualityPartStatus[] = ['To inspect', 'Awaiting PPC', 'In rework', 'Re-ordered', 'Partial', 'Approved', 'Locked']
export const MAX_PHOTOS = 6
export const MAX_REMARK = 1000

/** StatusBadge tones: OK positive, Rework warning, Reject danger, To inspect accent, Awaiting PPC purple, Locked neutral. */
export type QualityTone = 'neutral' | 'blue' | 'green' | 'amber' | 'red' | 'purple'
export const STATUS_TONE: Record<QualityPartStatus, QualityTone> = {
  'To inspect': 'blue', 'Awaiting PPC': 'purple', 'In rework': 'amber', 'Re-ordered': 'red', Partial: 'neutral', Approved: 'green', Locked: 'neutral',
}
export type VerdictKey = 'ok' | 'rework' | 'reject'
export const VERDICT_KEYS: readonly VerdictKey[] = ['ok', 'rework', 'reject']
export const VERDICT_LABEL: Record<VerdictKey, string> = { ok: 'OK', rework: 'Rework', reject: 'Reject' }
export const VERDICT_TONE: Record<VerdictKey, QualityTone> = { ok: 'green', rework: 'amber', reject: 'red' }

const LOCK_LABELS: Record<QualityLock['kind'], string> = {
  'not-ordered': 'Not ordered yet', 'awaiting-delivery': 'Awaiting receipt', 'in-house': 'In-house · awaiting machining',
}
export const isLocked = (part: Pick<QualityBoardPart, 'status'>) => part.status === 'Locked'
export const lockLabel = (part: Pick<QualityBoardPart, 'lock'>) => part.lock ? part.lock.label || LOCK_LABELS[part.lock.kind] : 'Locked'

/** Lots still waiting for a verdict. */
export const openLots = (part: Pick<QualityBoardPart, 'lots'>) => part.lots.filter((lot) => !lot.verdict)
/** A verdict Quality may still correct: recorded, not yet confirmed by PPC. */
export const isEditable = (lot: QualityBoardLot) => !!lot.verdict && !lot.finalizedAt

/** Ledger buckets as the board shows them: rework and reject include pieces already sent back or re-ordered. */
export type SegmentKey = 'ok' | 'awaiting' | 'rework' | 'reject' | 'pending'
export const SEGMENT_LABEL: Record<SegmentKey, string> = { ok: 'OK', awaiting: 'To inspect', rework: 'Rework', reject: 'Reject', pending: 'Not received' }
export function ledgerSegments(ledger: PieceLedger): { key: SegmentKey; count: number }[] {
  return [
    { key: 'ok', count: ledger.ok },
    { key: 'awaiting', count: ledger.awaiting },
    { key: 'rework', count: ledger.reworkToConfirm + ledger.atVendor },
    { key: 'reject', count: ledger.rejectToConfirm + ledger.reordered },
    { key: 'pending', count: ledger.originalPending + Math.max(0, ledger.shortfall) },
  ]
}

/** OK pieces against required pieces over a set of parts; a part never counts more OK pieces than it needs. */
export function okProgress(parts: readonly Pick<QualityBoardPart, 'ledger'>[]) {
  const required = parts.reduce((sum, part) => sum + part.ledger.required, 0)
  const ok = parts.reduce((sum, part) => sum + Math.min(part.ledger.ok, part.ledger.required), 0)
  return { ok, required, percent: required ? Math.round((ok / required) * 100) : 0 }
}

/** Ledger totals over a set of parts, for an assembly's stack bar. */
export function sumSegments(parts: readonly Pick<QualityBoardPart, 'ledger'>[]) {
  const totals: Record<SegmentKey, number> = { ok: 0, awaiting: 0, rework: 0, reject: 0, pending: 0 }
  for (const part of parts) for (const segment of ledgerSegments(part.ledger)) totals[segment.key] += segment.count
  return totals
}

// ---- Quality sheet: queue tabs, machine rail, inspect queue and arrival labels ----

/** A queue tab per piece bucket, so a bar segment and its tab are the same thing. */
export type QualityTab = 'all' | SegmentKey
export const QUALITY_TABS: readonly QualityTab[] = ['all', 'awaiting', 'rework', 'reject', 'pending', 'ok']
export const TAB_LABEL: Record<QualityTab, string> = { all: 'All parts', awaiting: 'To inspect', rework: 'Rework', reject: 'Reject', pending: 'Not received', ok: 'Done' }
const segmentCount = (part: Pick<QualityBoardPart, 'ledger'>, key: SegmentKey) => ledgerSegments(part.ledger).find((segment) => segment.key === key)?.count ?? 0
/** To inspect follows the server's status; Done means every required piece is OK; the rest hold pieces in that bucket. A part can be in several. */
export function inTab(part: Pick<QualityBoardPart, 'status' | 'ledger'>, tab: QualityTab) {
  if (tab === 'all') return true
  if (tab === 'awaiting') return part.status === 'To inspect'
  if (tab === 'ok') return part.ledger.ok >= part.ledger.required
  return segmentCount(part, tab) > 0
}

export type MachineSummary = Batch & {
  parts: number; toInspect: number; totals: Record<SegmentKey, number>
  ok: number; required: number; percent: number
}
/** One entry per active batch, in the server's order (newest first). */
export function machineSummaries(machines: QualityBoard['machines'], parts: readonly QualityBoardPart[]): MachineSummary[] {
  return machines.map((machine) => {
    const mine = parts.filter((part) => part.machineCode === machine.code)
    return { ...machine, parts: mine.length, toInspect: mine.filter((part) => part.status === 'To inspect').length, totals: sumSegments(mine), ...okProgress(mine) }
  })
}

const PRIORITY_RANK: Record<QualityBoardPart['priority'], number> = { Urgent: 0, High: 1, Normal: 2 }
const oldestOpenLot = (part: QualityBoardPart) => Math.min(...openLots(part).map((lot) => Date.parse(lot.deliveredAt) || Number.MAX_SAFE_INTEGER))
/**
 * Parts with a lot waiting, in the order Quality should take them: the given machine first, then Urgent
 * before High before Normal, then the oldest lot, then sheet order.
 */
export function inspectQueue(parts: readonly QualityBoardPart[], near: { machineCode?: string; exclude?: string } = {}): QualityBoardPart[] {
  const order = new Map(parts.map((part, index) => [part.id, index]))
  return parts.filter((part) => part.status === 'To inspect' && part.id !== near.exclude).sort((a, b) =>
    Number(b.machineCode === near.machineCode) - Number(a.machineCode === near.machineCode)
    || PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]
    || oldestOpenLot(a) - oldestOpenLot(b)
    || order.get(a.id)! - order.get(b.id)!)
}

/** Today's YYYY-MM-DD in India time, as the server counts due days. */
export { istToday }

const STAGE_TEXT: Record<IncomingStage, string> = {
  'Not planned': 'Not planned yet', 'Needs vendor': 'Needs vendor', 'RFQ sent': 'RFQ sent', 'PO to send': 'PO to send',
  Ordered: 'Ordered', Delayed: 'Delayed', 'In-house': 'In-house · machining',
}
/** "Ordered · due 22 Oct", "Ordered · due today" (amber), "Delayed · 2d late" (red): where the next pieces are and when they are due. */
export function arrivalLabel(incoming: QualityIncoming, today: string): { label: string; tone: QualityTone } {
  const text = STAGE_TEXT[incoming.stage]
  const shipping = incoming.stage === 'Ordered' || incoming.stage === 'Delayed'
  if (!shipping) return { label: text, tone: 'neutral' }
  const due = validDay(incoming.due)
  const days = due ? daysBetween(today, due) : undefined
  const delayed = incoming.stage === 'Delayed'
  if (days === undefined) return { label: text, tone: delayed ? 'red' : 'blue' }
  if (days < 0) return { label: `${text} · ${-days}d late`, tone: 'red' }
  if (days === 0) return { label: `${text} · due today`, tone: delayed ? 'red' : 'amber' }
  return { label: `${text} · due ${dayLabel(due!)}`, tone: delayed ? 'red' : 'blue' }
}

export const pieces = (count: number) => `${count} ${count === 1 ? 'piece' : 'pieces'}`
export const stampDay = (iso: string) => {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? iso : new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' }).format(date)
}
/** "OK 3 · Rework 1 · by Quality Lead · 15 Oct": the non-zero counts, who inspected and when. */
export function verdictStamp(verdict: QualityVerdictView) {
  const counts = VERDICT_KEYS.filter((key) => verdict.counts[key] > 0).map((key) => `${VERDICT_LABEL[key]} ${verdict.counts[key]}`)
  return [...counts, `by ${verdict.by}`, stampDay(verdict.at)].join(' · ')
}

export interface MachineSection { code: string; name: string; status?: QualityBoard['machines'][number]['status']; parts: QualityBoardPart[]; assemblies: AssemblySection[] }
export interface AssemblySection { key: string; machineCode: string; code: string; name: string; parts: QualityBoardPart[] }
/** Every machine on the board (active, or on hold) with its parts grouped by assembly, in the server's order. */
export function boardSections(machines: QualityBoard['machines'], parts: readonly QualityBoardPart[]): MachineSection[] {
  return machines.map((machine) => {
    const mine = parts.filter((part) => part.machineCode === machine.code)
    const assemblies = new Map<string, AssemblySection>()
    for (const part of mine) {
      const key = `${machine.code}-${part.assemblyCode}`
      const group = assemblies.get(key) ?? { key, machineCode: machine.code, code: part.assemblyCode, name: part.assemblyName, parts: [] }
      group.parts.push(part)
      assemblies.set(key, group)
    }
    return { ...machine, parts: mine, assemblies: [...assemblies.values()] }
  })
}

export interface FindingDraft { defects: DefectCategory[]; remark: string; photoCount: number }
export interface VerdictDraft { counts: Record<VerdictKey, number>; findings: Record<'rework' | 'reject', FindingDraft>; reason: string }

/** What still stops a verdict from being saved (the server checks the same rules), or null when it can be saved. */
export function verdictProblem(draft: VerdictDraft, lot: Pick<QualityBoardLot, 'qty' | 'verdict'>): string | null {
  const values = VERDICT_KEYS.map((key) => draft.counts[key])
  if (!values.every((value) => Number.isInteger(value) && value >= 0)) return 'Counts must be whole numbers.'
  const total = values.reduce((sum, value) => sum + value, 0)
  if (total < lot.qty) return `Allocate ${pieces(lot.qty - total)} more.`
  if (total > lot.qty) return `${pieces(total - lot.qty)} too many: this lot has ${lot.qty}.`
  const before = lot.verdict?.counts.ok ?? 0
  if (draft.counts.ok < before) return `OK pieces are approved and stay approved: keep at least ${before}.`
  for (const key of ['rework', 'reject'] as const) {
    if (!draft.counts[key]) continue
    const finding = draft.findings[key]
    const name = VERDICT_LABEL[key].toLowerCase()
    if (!finding.defects.length) return `Pick the ${name} defect.`
    if (!finding.remark.trim()) return `Add a ${name} remark.`
    if (finding.remark.trim().length > MAX_REMARK) return `Shorten the ${name} remark to ${MAX_REMARK} characters.`
    if (finding.photoCount > MAX_PHOTOS) return `Keep up to ${MAX_PHOTOS} ${name} photos.`
  }
  if (lot.verdict && !draft.reason.trim()) return 'Give a reason for changing the verdict.'
  return null
}

// PPC quality returns: built from the PPC workspace, i.e. each part's quality record (lots, reworks,
// backlog and the server ledger) and its vendor flow. Nothing here recomputes the ledger.

export const pcs = (count: number) => `${count} ${count === 1 ? 'pc' : 'pcs'}`
const verb = (count: number, one: string, many: string) => count === 1 ? one : many

/** The sheet's Quality chips: OK progress first, then what still needs work, PPC's own step first. */
export function qualityChips(ledger: PieceLedger): { label: string; tone: QualityTone }[] {
  const toConfirm = ledger.reworkToConfirm + ledger.rejectToConfirm
  const chips: { label: string; tone: QualityTone }[] = [{ label: `OK ${Math.max(0, Math.min(ledger.ok, ledger.required))}/${ledger.required}`, tone: ledger.ok >= ledger.required ? 'green' : 'neutral' }]
  if (toConfirm) chips.push({ label: `To confirm ${toConfirm}`, tone: 'purple' })
  if (ledger.atVendor) chips.push({ label: `Rework ${ledger.atVendor}`, tone: 'amber' })
  if (ledger.reordered) chips.push({ label: `Re-order ${ledger.reordered}`, tone: 'red' })
  if (ledger.awaiting) chips.push({ label: `To inspect ${ledger.awaiting}`, tone: 'blue' })
  if (ledger.shortfall > 0) chips.push({ label: `Short ${ledger.shortfall}`, tone: 'red' })
  return chips
}

/**
 * Values of the sheet's Quality filter; a part can be in several at once. The server sends a ledger only
 * once pieces reached Quality, so a part whose only delivery was withdrawn has no inspection yet.
 */
export const QUALITY_STATES = ['To confirm', 'Rework at vendor', 'Re-ordered', 'To inspect', 'Short', 'All OK', 'No inspection yet'] as const
export function qualityStates(part: Pick<Part, 'quality'>): string[] {
  const ledger = part.quality?.ledger
  if (!ledger) return ['No inspection yet']
  return [
    ledger.reworkToConfirm + ledger.rejectToConfirm > 0 && 'To confirm',
    ledger.atVendor > 0 && 'Rework at vendor',
    ledger.reordered > 0 && 'Re-ordered',
    ledger.awaiting > 0 && 'To inspect',
    ledger.shortfall > 0 && 'Short',
    ledger.ok >= ledger.required && 'All OK',
  ].filter((value): value is string => !!value)
}

export type ReturnTab = 'confirm' | 'rework' | 'reorder' | 'closed'
export const RETURN_TABS: readonly ReturnTab[] = ['confirm', 'rework', 'reorder', 'closed']
export const RETURN_TAB_LABEL: Record<ReturnTab, string> = { confirm: 'To confirm', rework: 'Rework', reorder: 'Re-orders', closed: 'Closed' }

/** The rework stepper: At vendor, then Received. Delayed is not a step: it is At vendor past the day due back. */
export const RETURN_STEPS: readonly ReturnStatus[] = ['At vendor', 'Received']
/** Moving back from Received needs a reason (the server checks the same). */
export const isBackward = (from: ReturnStatus, to: ReturnStatus) => RETURN_STEPS.indexOf(to) < RETURN_STEPS.indexOf(from)

const liveLots = (part: Pick<Part, 'quality'>) => (part.quality?.lots ?? []).filter((lot) => !lot.voidedAt && !lot.supersededAt)
const vendorFlow = (part: Part) => part.ppc.route === 'Vendor' ? part.ppc.vendor : undefined
const returnedPieces = (lot: InspectionLot) => lot.verdict ? lot.verdict.counts.rework + lot.verdict.counts.reject : 0
/** No RFQ and no purchase order went out on this order yet. */
export const nothingSent = (flow: VendorFlow) => !flow.orderSentAt && !flow.rfqSentAt && !Object.keys(flow.rfqSentTo ?? {}).length

/** Quality sent pieces back on this lot and PPC has not confirmed it yet. */
export const awaitsConfirm = (lot: InspectionLot) => !lot.voidedAt && !lot.supersededAt && !!lot.verdict && !lot.finalizedAt && returnedPieces(lot) > 0

/** Rework stays open until Quality has inspected what came back. */
const reworkOpen = (part: Part, batch: ReworkBatch) => {
  if (batch.status !== 'Received') return true
  const back = liveLots(part).find((lot) => lot.id === batch.returnLotId)
  return !!back && !back.verdict
}
/** The lot a received replacement order handed to Quality. */
const replacementLot = (part: Part, flow: VendorFlow) => liveLots(part).find((lot) => lot.source === 'Replacement' && lot.orderRef === (flow.poNumber ?? flow.orderSentAt))
/** A replacement order stays open until Quality has inspected the pieces it brought. */
const replacementOpen = (part: Part, flow?: VendorFlow): flow is VendorFlow => {
  if (!flow?.reorder) return false
  if (flow.deliveryStatus !== 'Received') return true
  const lot = replacementLot(part, flow)
  return !!lot && !lot.verdict
}

/**
 * Where re-ordered pieces go now, as the server decides: a new order cycle once the order is received, or while a sent
 * one is still coming (it keeps coming on its own PO, partial ordering); into an unsent replacement, or into what is
 * still to order on a part ordered in portions. Otherwise they wait for the current order to be placed.
 */
function reorderPath(part: Part, flow: VendorFlow): 'cycle' | 'split' | 'grow' | 'rest' | 'wait' {
  if (flow.deliveryStatus === 'Received') return 'cycle'
  if (flow.reorder && nothingSent(flow)) return 'grow'
  if (!flow.orderSentAt && flow.orderQty !== undefined && portionsOf(part).length) return 'rest'
  return flow.orderSentAt ? 'split' : 'wait'
}

/**
 * Pieces PPC can re-order now: the backlog plus any shortfall, unless the current order is still being placed (the
 * server refuses then).
 */
export function startableReorder(part: Part): number {
  const flow = vendorFlow(part)
  if (!flow || !part.quality) return 0
  const qty = (part.quality.reorderBacklog?.qty ?? 0) + Math.max(0, part.quality.ledger?.shortfall ?? 0)
  return qty > 0 && reorderPath(part, flow) !== 'wait' ? qty : 0
}

/** Where a replacement order stands on the ladder Needs vendor, RFQ sent, PO sent, Received, and the page that moves it on. */
export const REORDER_STEPS = ['Needs vendor', 'RFQ sent', 'PO sent', 'Received'] as const
export function reorderProgress(flow: VendorFlow, today = istToday()): { step: number; label: string; tone: QualityTone; next: 'quotation' | 'order' | 'receiving' | null } {
  if (flow.deliveryStatus === 'Received') return { step: 3, label: 'Received · with Quality', tone: 'green', next: null }
  const delayed = deliveryStage(flow, today) === 'Delayed'
  if (flow.orderSentAt) return { step: 2, label: `${delayed ? 'Delayed' : 'PO sent'} · ${flow.poNumber ?? 'order sent'}`, tone: delayed ? 'red' : 'blue', next: 'receiving' }
  if (flow.winningVendorCode) return { step: 1, label: flow.sourcing === 'Direct' ? 'Direct order · PO to send' : 'Winner chosen · PO to send', tone: 'purple', next: 'order' }
  if (flow.rfqSentAt || Object.keys(flow.rfqSentTo ?? {}).length) return { step: 1, label: 'RFQ sent · awaiting prices', tone: 'blue', next: 'quotation' }
  return { step: 0, label: flow.selectedVendorCodes.some(Boolean) && flow.sourcing !== 'Direct' ? 'Vendors chosen · RFQ to send' : 'Needs vendor', tone: 'amber', next: 'quotation' }
}

export interface ConfirmItem { kind: 'confirm'; key: string; part: Part; lot: InspectionLot }
export interface ReworkItem { kind: 'rework'; key: string; part: Part; batch: ReworkBatch; lot?: InspectionLot; returnLot?: InspectionLot }
export interface ReorderItem {
  kind: 'reorder'; key: string; part: Part
  /** The open replacement order, if any. */
  flow?: VendorFlow
  backlog: number
  /** Pieces "Start re-order" would order now; 0 while it cannot start. */
  startable: number
  /** Pieces still to be replaced: the open replacement, the backlog and any shortfall. */
  qty: number
  /** The rejected lots behind it, for their findings. */
  lots: InspectionLot[]
}
export interface ClosedItem { kind: 'closed'; key: string; part: Part; lot: InspectionLot; reworks: ReworkBatch[] }
export type ReturnItem = ConfirmItem | ReworkItem | ReorderItem | ClosedItem

/**
 * PPC's return work across the given parts: verdicts to confirm, rework batches at the vendor, open
 * re-orders, and confirmed returns whose follow-ups are all done (closed). `today` (India) tells delayed rework.
 */
export function returnBoard(parts: readonly Part[], today = istToday()): { confirm: ConfirmItem[]; rework: ReworkItem[]; reorder: ReorderItem[]; closed: ClosedItem[] } {
  const confirm: ConfirmItem[] = [], rework: ReworkItem[] = [], reorder: ReorderItem[] = [], closed: ClosedItem[] = []
  for (const part of parts) {
    const quality = part.quality
    if (!quality) continue
    const lots = liveLots(part)
    const flow = vendorFlow(part)
    // Replacements still open: the live one, and any a later re-order moved aside while it was coming (partial ordering).
    const replacements = orderFlowsOf(part).filter((item): item is VendorFlow => replacementOpen(part, item))
    const open = replacementOpen(part, flow) ? flow : replacements.at(-1)
    const replacing = new Set(replacements.flatMap((item) => item.reorder?.lotIds ?? []))
    const backlogIds = quality.reorderBacklog?.lotIds ?? []
    for (const lot of lots) if (awaitsConfirm(lot)) confirm.push({ kind: 'confirm', key: `${part.id}:${lot.id}`, part, lot })
    for (const batch of quality.reworks) {
      if (reworkOpen(part, batch)) rework.push({ kind: 'rework', key: `${part.id}:${batch.id}`, part, batch, lot: lots.find((lot) => lot.id === batch.lotId), returnLot: lots.find((lot) => lot.id === batch.returnLotId) })
    }
    const backlog = quality.reorderBacklog?.qty ?? 0
    const startable = startableReorder(part)
    if (open || backlog > 0 || startable > 0) {
      const ids = new Set([...replacing, ...backlogIds])
      reorder.push({
        kind: 'reorder', key: `${part.id}:reorder`, part, flow: open, backlog, startable,
        qty: replacements.reduce((total, item) => total + (item.orderQty ?? 0), 0) + backlog + Math.max(0, quality.ledger?.shortfall ?? 0),
        lots: lots.filter((lot) => ids.has(lot.id)),
      })
    }
    for (const lot of lots) {
      if (!lot.finalizedAt || !returnedPieces(lot)) continue
      const batches = quality.reworks.filter((batch) => batch.lotId === lot.id)
      const pending = batches.some((batch) => reworkOpen(part, batch)) || backlogIds.includes(lot.id) || replacing.has(lot.id)
      if (!pending) closed.push({ kind: 'closed', key: `${part.id}:${lot.id}`, part, lot, reworks: batches })
    }
  }
  // Oldest work first, with a delayed rework and a re-order PPC can start now ahead; history newest first.
  const time = (value?: string) => (value ? Date.parse(value) : 0) || 0
  confirm.sort((a, b) => time(a.lot.verdict?.at) - time(b.lot.verdict?.at))
  const delayed = (item: ReworkItem) => Number(reworkStage(item.batch, today) === 'Delayed')
  rework.sort((a, b) => delayed(b) - delayed(a) || time(a.batch.confirmedAt) - time(b.batch.confirmedAt))
  reorder.sort((a, b) => Number(b.startable > 0) - Number(a.startable > 0) || a.part.partNo.localeCompare(b.part.partNo))
  closed.sort((a, b) => time(b.lot.finalizedAt) - time(a.lot.finalizedAt))
  return { confirm, rework, reorder, closed }
}

/** The PPC nav badge: verdicts waiting for confirmation plus re-orders PPC can start now. */
export function returnsBadge(parts: readonly Part[]) {
  return parts.reduce((total, part) => total + liveLots(part).filter(awaitsConfirm).length + (startableReorder(part) > 0 ? 1 : 0), 0)
}

export interface ReturnProgress {
  /** The Quality returns tab that lists it. */
  tab: ReturnTab
  /** For a status cell: "Rework · Delayed". */
  status: string
  /** For the Quality chips: "Rework 1 · Delayed". */
  chip: string
  tone: QualityTone
}
/**
 * Where the part's open Quality return stands, as Quality returns shows it: a verdict to confirm first,
 * then rework (a delayed batch first), then a re-order. Undefined when nothing is open.
 */
export function returnProgress(part: Part, today = istToday()): ReturnProgress | undefined {
  const board = returnBoard([part], today)
  if (board.confirm.length) {
    const back = board.confirm.reduce((sum, item) => sum + returnedPieces(item.lot), 0)
    return { tab: 'confirm', status: 'Return to confirm', chip: `To confirm ${back}`, tone: 'purple' }
  }
  const rework = board.rework[0]
  if (rework) {
    const qty = board.rework.reduce((sum, item) => sum + item.batch.qty, 0)
    const stage = reworkStage(rework.batch, today)
    if (stage === 'Received') return { tab: 'rework', status: 'Rework back · to inspect', chip: `Rework ${qty} · back`, tone: 'blue' }
    return { tab: 'rework', status: `Rework · ${stage}`, chip: `Rework ${qty} · ${stage}`, tone: stage === 'Delayed' ? 'red' : 'amber' }
  }
  const reorder = board.reorder[0]
  if (!reorder) return undefined
  if (reorder.flow) {
    const progress = reorderProgress(reorder.flow, today)
    return { tab: 'reorder', status: `Re-order · ${progress.label}`, chip: `Re-order · ${progress.label}`, tone: progress.tone }
  }
  const text = reorder.startable > 0 ? 'Re-order · ready to start' : 'Re-order · waiting for receipt'
  return { tab: 'reorder', status: text, chip: text, tone: 'red' }
}

/**
 * What confirming a lot does, in plain words, before PPC confirms. Follows the server's re-order rule:
 * a received order starts a new order cycle, an unsent replacement grows, otherwise the pieces wait.
 */
export function confirmOutcome(part: Part, lot: InspectionLot, vendorName: (code?: string) => string): { kind: 'rework' | 'reject'; text: string }[] {
  const { rework, reject } = lot.verdict?.counts ?? { rework: 0, reject: 0 }
  const lines: { kind: 'rework' | 'reject'; text: string }[] = []
  if (part.ppc.route === 'In-house') {
    // In-house pieces go back to the shop floor; PPC marks them Received when machined and they return to Quality.
    if (rework > 0) lines.push({ kind: 'rework', text: `${pieces(rework)} ${verb(rework, 'goes', 'go')} back to machining for rework.` })
    if (reject > 0) lines.push({ kind: 'reject', text: `${pieces(reject)} ${verb(reject, 'is', 'are')} machined again from new material.` })
    return lines
  }
  if (rework > 0) lines.push({ kind: 'rework', text: `${pieces(rework)} ${verb(rework, 'goes', 'go')} back to ${vendorName(lot.vendorCode)} for rework on ${lot.poNumber ?? 'the same order'}.` })
  if (reject > 0) {
    const flow = vendorFlow(part)
    const backlog = part.quality?.reorderBacklog?.qty ?? 0
    const waiting = backlog ? `, together with ${pieces(backlog)} already waiting` : ''
    const path = flow ? reorderPath(part, flow) : 'wait'
    const text = path === 'cycle'
      ? `${pieces(reject)} ${verb(reject, 'is', 'are')} re-ordered${waiting}: the part returns to Get quotation for a new RFQ or direct order with a new PO.`
      : path === 'split'
        ? `${pieces(reject)} ${verb(reject, 'is', 'are')} re-ordered${waiting} on a new order cycle; ${flow?.poNumber ?? 'the current order'} keeps coming on its own PO.`
      : path === 'grow'
        ? `${pieces(reject)} ${verb(reject, 'is', 'are')} added to the open re-order, which then covers ${pieces((flow!.orderQty ?? 0) + reject + backlog)}.`
      : path === 'rest'
        ? `${pieces(reject)} ${verb(reject, 'is', 'are')} added to what is still to order, which then covers ${pieces((flow!.orderQty ?? 0) + reject + backlog)}.`
        : `${pieces(reject)} ${verb(reject, 'waits', 'wait')} to be re-ordered until the current order${flow?.poNumber ? ` ${flow.poNumber}` : ''} is placed.`
    lines.push({ kind: 'reject', text })
  }
  return lines
}
