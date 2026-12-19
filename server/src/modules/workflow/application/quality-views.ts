import {
  assemblyCodeOf, assemblyCodesOf, assemblyPartsOf, assemblySummary, backfillDelivery, DEFECTS, FINDING_KINDS, hasLiveLots, liveLots, needsDeliveryBackfill, openIssues,
  pieceLedger, qualityIncoming, qualityLock, qualityStatus, requiredPieces, serialName, serialsOf, vendorFlowOf, vendorHistoryOf, type AssemblyBuild, type AssemblyStatus, type DefectCategory, type Finding, type InspectionLot, type LotSource,
  type PieceLedger, type QualityIncoming, type QualityLock, type QualityPartStatus, type Verdict,
} from './quality.js'
import { batchesOf, type BatchSummary } from './batches.js'
import { pendingRevisionOf } from './drawing-revision.js'
import { partPriority } from './models.js'
import type { AttachmentRecord, MachineRecord, PartRecord, WorkflowState } from './state.js'
import { onBoard } from './order-status.js'

/**
 * Role projections of quality data. Every view is an explicit whitelist: never spread a part, a
 * lot or an attachment, so prices, PO numbers, quotes, emails, machinists and Drive IDs cannot leak.
 */

export interface AttachmentRef { id: string; name: string; type: 'PDF' | 'STEP' | 'DXF' | 'IMAGE'; attachedAt: string; rev?: number }
export interface QualityFindingView { defects: DefectCategory[]; remark: string; photos: AttachmentRef[] }
export interface QualityVerdictView { counts: { ok: number; rework: number; reject: number }; findings: { rework?: QualityFindingView; reject?: QualityFindingView }; at: string; by: string }
export interface QualityBoardLot {
  id: string; round: number; source: LotSource; qty: number; deliveredAt: string; vendorName?: string
  verdict?: QualityVerdictView; finalizedAt?: string; issueRemark?: string; drawingRevised?: boolean
  supersededAt?: string; supersededBy?: string; supersededByRev?: number
}
export interface QualityBoardPart {
  /** `quantity` is what Quality inspects towards: every machine of the order; `units` is how many machines that is. */
  id: string; machineCode: string; partNo: string; assemblyCode: string; assemblyName: string; partName: string; quantity: number; units: number
  priority: 'Urgent' | 'High' | 'Normal'; material: string; hardening: string; surfaceTreatment: string
  preview?: AttachmentRef; drawing?: AttachmentRef; vendorName?: string
  /** The revision the Designer asked for, while the Director decides. */
  revisionPending?: number
  qualityRevision: number; status: QualityPartStatus; lock?: QualityLock; incoming?: QualityIncoming; ledger: PieceLedger; lots: QualityBoardLot[]; supersededLots?: QualityBoardLot[]
}
export interface QualityBoard { machines: BatchSummary[]; parts: QualityBoardPart[]; defects: DefectCategory[] }

export const attachmentRef = (file: AttachmentRecord): AttachmentRef => ({ id: file.id, name: file.name, type: file.type, attachedAt: file.attachedAt, ...(file.rev ? { rev: file.rev } : {}) })

const ledgerView = (ledger: PieceLedger): PieceLedger => ({
  required: ledger.required, ok: ledger.ok, awaiting: ledger.awaiting, reworkToConfirm: ledger.reworkToConfirm, rejectToConfirm: ledger.rejectToConfirm,
  atVendor: ledger.atVendor, reordered: ledger.reordered, originalPending: ledger.originalPending, shortfall: ledger.shortfall,
})

const findingView = (finding: Finding): QualityFindingView => ({ defects: [...finding.defects], remark: finding.remark, photos: finding.photos.map(attachmentRef) })

export function verdictView(verdict: Verdict): QualityVerdictView {
  const findings: QualityVerdictView['findings'] = {}
  for (const kind of FINDING_KINDS) { const finding = verdict.findings[kind]; if (finding) findings[kind] = findingView(finding) }
  return { counts: { ok: verdict.counts.ok, rework: verdict.counts.rework, reject: verdict.counts.reject }, findings, at: verdict.at, by: verdict.by }
}

const vendorNameOf = (state: WorkflowState, code: string | undefined) => {
  if (!code) return undefined
  const name = state.vendors.find((vendor) => vendor.code === code)?.name
  return typeof name === 'string' && name ? name : undefined
}

function lotView(state: WorkflowState, part: PartRecord, lot: InspectionLot): QualityBoardLot {
  const vendorName = vendorNameOf(state, lot.vendorCode)
  const issueRemark = lot.issueId ? part.quality?.issues.find((issue) => issue.id === lot.issueId)?.remark : undefined
  const drawingRevised = !!lot.verdict?.drawingId && !!part.drawing && lot.verdict.drawingId !== part.drawing.id
  return {
    id: lot.id, round: lot.round, source: lot.source, qty: lot.qty, deliveredAt: lot.deliveredAt,
    ...(vendorName ? { vendorName } : {}),
    ...(lot.verdict ? { verdict: verdictView(lot.verdict) } : {}),
    ...(lot.finalizedAt ? { finalizedAt: lot.finalizedAt } : {}),
    ...(lot.supersededAt ? { supersededAt: lot.supersededAt, supersededBy: lot.supersededBy, ...(lot.supersededByRev !== undefined ? { supersededByRev: lot.supersededByRev } : {}) } : {}),
    ...(issueRemark ? { issueRemark } : {}),
    ...(drawingRevised ? { drawingRevised } : {}),
  }
}

/** The current order's vendor (winner, or the direct-order vendor), else the vendor of the latest lot. */
function currentVendorName(state: WorkflowState, part: PartRecord) {
  const flow = vendorFlowOf(part)
  const current = flow?.winningVendorCode ?? (flow?.sourcing === 'Direct' ? flow.selectedVendorCodes?.[0] : undefined)
  const latest = [...liveLots(part)].sort((a, b) => b.round - a.round).find((lot) => lot.vendorCode)?.vendorCode
  return vendorNameOf(state, current) ?? vendorNameOf(state, latest)
}

export function qualityBoardPart(state: WorkflowState, part: PartRecord): QualityBoardPart {
  const ledger = pieceLedger(part)
  const status = qualityStatus(part, ledger)
  const vendorName = currentVendorName(state, part)
  const incoming = qualityIncoming(part)
  const pending = pendingRevisionOf(state, part.designId)
  const superseded = (part.quality?.lots ?? []).filter((lot) => !!lot.supersededAt)
  return {
    id: part.id, machineCode: part.machineCode, partNo: part.partNo, assemblyCode: assemblyCodeOf(part.partNo), assemblyName: part.assemblyName,
    partName: part.partName, quantity: requiredPieces(part), units: part.units ?? 1, priority: partPriority(part), material: part.material, hardening: part.hardening, surfaceTreatment: part.surfaceTreatment,
    // The board lists MFG parts with drawings only, so their preview is viewable through /api/attachments.
    ...(part.preview && part.drawing ? { preview: attachmentRef(part.preview) } : {}),
    ...(part.drawing ? { drawing: attachmentRef(part.drawing) } : {}),
    ...(vendorName ? { vendorName } : {}),
    ...(pending ? { revisionPending: pending.rev } : {}),
    qualityRevision: part.quality?.revision ?? 0, status, ...(status === 'Locked' ? { lock: qualityLock(part) } : {}),
    // Only the stage and the agreed day: never the quote, price or PO behind them.
    ...(incoming ? { incoming: incoming.due ? { stage: incoming.stage, due: incoming.due } : { stage: incoming.stage } } : {}),
    ledger: ledgerView(ledger),
    lots: liveLots(part).sort((a, b) => a.round - b.round).map((lot) => lotView(state, part, lot)),
    ...(superseded.length ? { supersededLots: superseded.sort((a, b) => a.round - b.round).map((lot) => lotView(state, part, lot)) } : {}),
  }
}

/**
 * PPC's view of a part, as one entry of the PPC /api/workspace: the whole record, with the
 * server-computed piece ledger on parts with inspection records, i.e. received pieces or archived
 * orders. A part whose only delivery was withdrawn has none, so it shows as not inspected yet.
 * The HTTP layer still withholds file links for roles without drawing downloads.
 */
export const ppcPartView = (part: PartRecord): PartRecord => part.quality && (hasLiveLots(part) || vendorHistoryOf(part).length)
  ? { ...part, quality: { ...part.quality, ledger: pieceLedger(part) } }
  : part

/** Parts Quality inspects: MFG parts with a drawing on active machines (read-only on hold). STD parts are never shown. */
export const onQualityBoard = (state: WorkflowState, part: PartRecord) =>
  part.kind === 'MFG' && !!part.drawing && state.machines.some((machine) => machine.code === part.machineCode && onBoard(machine))

export function qualityBoard(state: WorkflowState): QualityBoard {
  const machines = activeMachines(state)
  const key = (part: QualityBoardPart) => [part.machineCode, part.assemblyCode, part.partNo]
  const parts = state.parts.filter((part) => onQualityBoard(state, part)).map((part) => qualityBoardPart(state, part)).sort((a, b) => {
    const [left, right] = [key(a), key(b)]
    for (let index = 0; index < left.length; index++) if (left[index] !== right[index]) return left[index] < right[index] ? -1 : 1
    return 0
  })
  return { machines, parts, defects: [...DEFECTS] }
}

// ---- Assembly and the Director's readiness strip ----

export type AssemblyPendingLabel = 'Not received yet' | 'In-house' | 'Awaiting inspection' | 'In rework' | 'Rejected · awaiting PPC' | 'Re-ordered' | 'Issue raised' | 'Quantity changed'
export interface AssemblyPending { label: AssemblyPendingLabel; pieces: number }
export interface AssemblyBoardPart {
  /** `quantity` is per machine; `required` for every machine of the order. */
  id: string; partNo: string; partName: string; quantity: number; required: number; okCount: number
  priority: 'Urgent' | 'High' | 'Normal'; material: string; hardening: string; surfaceTreatment: string
  /** Only on parts with a drawing: other previews are not viewable outside the Designer sheet. */
  preview?: AttachmentRef; drawing?: AttachmentRef
  qualityRevision: number
  /** Inspection stamps: who approved how many pieces, and when. */
  stamps: { by: string; at: string; ok: number }[]
  /** Where the pieces that are not OK are; each piece is counted once. */
  pending: AssemblyPending[]
  /** `serial` names the machine the pieces came out of; absent when raised on the kit pool. */
  openIssues: { id: string; pieces: number; remark: string; raisedAt: string; raisedBy: string; serial?: number }[]
}
export interface AssemblyBuildView { status: 'In build' | 'Completed'; startedAt: string; startedBy: string; completedAt?: string; completedBy?: string }
/** One machine's cell: its build status, red flag, whether it can complete now, and its build revision. */
export interface AssemblyCellView { serial: number; name: string; status: AssemblyStatus; issue: boolean; canComplete: boolean; revision: number; build?: AssemblyBuildView }
export interface AssemblyBoardAssembly {
  /** `${machineCode}:${code}` */
  key: string; machineCode: string; code: string; name: string; status: AssemblyStatus; issue: boolean
  /** Machines of the order, complete kits, kits no build holds, and builds started beyond the kits. */
  units: number; kits: number; free: number; short: number
  kit: { parts: number; pieces: number; ok: number }
  serials: AssemblyCellView[]
  parts: AssemblyBoardPart[]
}
/** Active orders with their machines (1-BPM5069…). */
export interface AssemblyBoard { machines: (BatchSummary & { serials: { serial: number; name: string }[] })[]; assemblies: AssemblyBoardAssembly[] }
export interface ProjectAssembly {
  code: string; name: string; parts: number; pieces: number
  ok: number; awaiting: number; rework: number; rejected: number; reordered: number; notDelivered: number
  status: AssemblyStatus; issue: boolean
  /** Machines of the order, complete kits of OK pieces, and machines that started and completed the assembly. */
  units: number; kits: number; started: number; completed: number
}

const total = (values: number[]) => values.reduce((sum, value) => sum + value, 0)
/** Active orders (and read-only ones on hold) as batches, newest first, so teams tell orders of one model apart by serials and client. */
const activeMachines = (state: WorkflowState) => batchesOf(state, onBoard)

/**
 * The ledger read views show. A part marked Received before inspection tracking gets its lot when
 * the Quality board first loads; until then its pieces count as awaiting inspection, not as missing.
 */
export function viewLedger(part: PartRecord): PieceLedger {
  if (!needsDeliveryBackfill(part)) return pieceLedger(part)
  return pieceLedger(backfillDelivery(part, { id: '', name: 'System' }, new Date(0).toISOString()).part)
}

/** Pieces of open Assembly issues that Quality has not inspected yet. */
const issueAwaiting = (part: PartRecord) => total(liveLots(part).filter((lot) => lot.source === 'Assembly issue' && !lot.verdict).map((lot) => lot.qty))

function pendingOf(part: PartRecord, ledger: PieceLedger): AssemblyPending[] {
  const inHouse = part.ppc.route === 'In-house'
  const issue = issueAwaiting(part)
  const buckets: [AssemblyPendingLabel, number][] = [
    ['Not received yet', inHouse ? 0 : ledger.originalPending],
    ['In-house', inHouse ? ledger.originalPending : 0],
    ['Awaiting inspection', ledger.awaiting - issue],
    // Returned rework pieces head back to the vendor once PPC confirms them; rejects wait for PPC to start the re-order.
    ['In rework', ledger.reworkToConfirm + ledger.atVendor],
    ['Rejected · awaiting PPC', ledger.rejectToConfirm],
    ['Re-ordered', ledger.reordered],
    ['Issue raised', issue],
    ['Quantity changed', Math.max(0, ledger.shortfall)],
  ]
  return buckets.filter(([, pieces]) => pieces > 0).map(([label, pieces]) => ({ label, pieces }))
}

export function assemblyBoardPart(part: PartRecord): AssemblyBoardPart {
  const ledger = viewLedger(part)
  const stamps = liveLots(part).filter((lot) => (lot.verdict?.counts.ok ?? 0) > 0).sort((a, b) => a.round - b.round)
    .map((lot) => ({ by: lot.verdict!.by, at: lot.verdict!.at, ok: lot.verdict!.counts.ok }))
  return {
    id: part.id, partNo: part.partNo, partName: part.partName, quantity: part.quantity, required: ledger.required, okCount: Math.max(0, ledger.ok),
    priority: partPriority(part), material: part.material, hardening: part.hardening, surfaceTreatment: part.surfaceTreatment,
    ...(part.preview && part.drawing ? { preview: attachmentRef(part.preview) } : {}),
    ...(part.drawing ? { drawing: attachmentRef(part.drawing) } : {}),
    qualityRevision: part.quality?.revision ?? 0,
    stamps,
    pending: pendingOf(part, ledger),
    openIssues: openIssues(part).map((issue) => ({ id: issue.id, pieces: issue.pieces, remark: issue.remark, raisedAt: issue.raisedAt, raisedBy: issue.raisedBy, ...(issue.serial !== undefined ? { serial: issue.serial } : {}) })),
  }
}

const buildView = (build: AssemblyBuild): AssemblyBuildView => ({
  status: build.status, startedAt: build.startedAt, startedBy: build.startedBy,
  ...(build.completedAt ? { completedAt: build.completedAt } : {}), ...(build.completedBy ? { completedBy: build.completedBy } : {}),
})

/** One assembly of an order as the Assembly board shows it: every MFG part of that code, STD parts never, and one cell per machine. */
export function assemblyView(state: WorkflowState, machineCode: string, code: string): AssemblyBoardAssembly {
  const summary = assemblySummary(state, machineCode, code)
  const parts = assemblyPartsOf(state, machineCode, code).sort((a, b) => a.partNo.localeCompare(b.partNo))
  return {
    key: `${machineCode}:${code}`, machineCode, code, name: summary.assemblyName, status: summary.status, issue: summary.issue,
    units: summary.units, kits: summary.kits, free: summary.free, short: summary.short,
    kit: { parts: summary.parts, pieces: summary.pieces, ok: summary.piecesOk },
    serials: summary.serials.map((cell) => ({
      serial: cell.serial, name: serialName(state, machineCode, cell.serial), status: cell.status, issue: cell.issue, canComplete: cell.canComplete, revision: cell.revision,
      ...(cell.build ? { build: buildView(cell.build) } : {}),
    })),
    parts: parts.map(assemblyBoardPart),
  }
}

/** Assemblies of all active orders, by order and assembly code. No vendor, order, price or machinist data. */
export function assemblyBoard(state: WorkflowState): AssemblyBoard {
  const machines = activeMachines(state).map((machine) => ({ ...machine, serials: serialsOf(state, machine.code).map((serial) => ({ serial, name: serialName(state, machine.code, serial) })) }))
  return { machines, assemblies: machines.flatMap((machine) => assemblyCodesOf(state, machine.code).map((code) => assemblyView(state, machine.code, code))) }
}

/**
 * The Director's per-assembly readiness: piece counts by stage and the build status, nothing else.
 * Pieces short after a quantity change count as not received. Draft projects have no assemblies yet.
 */
export function projectAssemblies(state: WorkflowState, project: MachineRecord): { assemblies: ProjectAssembly[] } {
  if (project.status === 'Draft') return { assemblies: [] }
  return {
    assemblies: assemblyCodesOf(state, project.code).map((code) => {
      const summary = assemblySummary(state, project.code, code)
      const ledgers = assemblyPartsOf(state, project.code, code).map(viewLedger)
      return {
        code, name: summary.assemblyName, parts: summary.parts, pieces: summary.pieces, ok: summary.piecesOk,
        awaiting: total(ledgers.map((ledger) => ledger.awaiting)),
        rework: total(ledgers.map((ledger) => ledger.reworkToConfirm + ledger.atVendor)),
        rejected: total(ledgers.map((ledger) => ledger.rejectToConfirm)),
        reordered: total(ledgers.map((ledger) => ledger.reordered)),
        notDelivered: total(ledgers.map((ledger) => ledger.originalPending + Math.max(0, ledger.shortfall))),
        status: summary.status, issue: summary.issue,
        units: summary.units, kits: Math.min(summary.kits, summary.units), started: summary.started, completed: summary.completed,
      }
    }),
  }
}
