import { assemblyCodeOf, DEFECTS, FINDING_KINDS, liveLots, pieceLedger, qualityLock, qualityStatus, vendorFlowOf, type DefectCategory, type Finding, type InspectionLot, type LotSource, type PieceLedger, type QualityLock, type QualityPartStatus, type Verdict } from './quality.js'
import type { AttachmentRecord, PartRecord, WorkflowState } from './state.js'

/**
 * Role projections of quality data. Every view is an explicit whitelist: never spread a part, a
 * lot or an attachment, so prices, PO numbers, quotes, emails, machinists and Drive IDs cannot leak.
 */

export interface AttachmentRef { id: string; name: string; type: 'PDF' | 'STEP' | 'IMAGE'; attachedAt: string }
export interface QualityFindingView { defects: DefectCategory[]; remark: string; photos: AttachmentRef[] }
export interface QualityVerdictView { counts: { ok: number; rework: number; reject: number }; findings: { rework?: QualityFindingView; reject?: QualityFindingView }; at: string; by: string }
export interface QualityBoardLot {
  id: string; round: number; source: LotSource; qty: number; deliveredAt: string; vendorName?: string
  verdict?: QualityVerdictView; finalizedAt?: string; issueRemark?: string; drawingRevised?: boolean
}
export interface QualityBoardPart {
  id: string; machineCode: string; partNo: string; assemblyCode: string; assemblyName: string; partName: string; quantity: number
  priority: 'Urgent' | 'High' | 'Normal'; material: string; hardening: string; surfaceTreatment: string
  preview?: AttachmentRef; drawing?: AttachmentRef; vendorName?: string
  qualityRevision: number; status: QualityPartStatus; lock?: QualityLock; ledger: PieceLedger; lots: QualityBoardLot[]
}
export interface QualityBoard { machines: { code: string; name: string }[]; parts: QualityBoardPart[]; defects: DefectCategory[] }

export const attachmentRef = (file: AttachmentRecord): AttachmentRef => ({ id: file.id, name: file.name, type: file.type, attachedAt: file.attachedAt })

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
  return {
    id: part.id, machineCode: part.machineCode, partNo: part.partNo, assemblyCode: assemblyCodeOf(part.partNo), assemblyName: part.assemblyName,
    partName: part.partName, quantity: part.quantity, priority: part.priority, material: part.material, hardening: part.hardening, surfaceTreatment: part.surfaceTreatment,
    // The board lists MFG parts with drawings only, so their preview is viewable through /api/attachments.
    ...(part.preview && part.drawing ? { preview: attachmentRef(part.preview) } : {}),
    ...(part.drawing ? { drawing: attachmentRef(part.drawing) } : {}),
    ...(vendorName ? { vendorName } : {}),
    qualityRevision: part.quality?.revision ?? 0, status, ...(status === 'Locked' ? { lock: qualityLock(part) } : {}),
    ledger: ledgerView(ledger),
    lots: liveLots(part).sort((a, b) => a.round - b.round).map((lot) => lotView(state, part, lot)),
  }
}

/** Parts Quality inspects: MFG parts with a drawing on active machines. STD parts are never shown. */
export const onQualityBoard = (state: WorkflowState, part: PartRecord) =>
  part.kind === 'MFG' && !!part.drawing && state.machines.some((machine) => machine.code === part.machineCode && machine.status === 'Active')

export function qualityBoard(state: WorkflowState): QualityBoard {
  const machines = state.machines.filter((machine) => machine.status === 'Active').map((machine) => ({ code: machine.code, name: machine.name })).sort((a, b) => a.code.localeCompare(b.code))
  const key = (part: QualityBoardPart) => [part.machineCode, part.assemblyCode, part.partNo]
  const parts = state.parts.filter((part) => onQualityBoard(state, part)).map((part) => qualityBoardPart(state, part)).sort((a, b) => {
    const [left, right] = [key(a), key(b)]
    for (let index = 0; index < left.length; index++) if (left[index] !== right[index]) return left[index] < right[index] ? -1 : 1
    return 0
  })
  return { machines, parts, defects: [...DEFECTS] }
}
