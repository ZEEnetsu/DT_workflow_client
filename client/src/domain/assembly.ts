import { pcs, type QualityTone } from './quality'
import type { AssemblyBoardAssembly, AssemblyBoardPart, AssemblyCell, AssemblyPending, AssemblyPendingLabel, AssemblyStatus, ProjectAssembly } from './types'

// Labels and tones for the Assembly board and the Director's readiness strip. Status, kits, readiness and
// the pending pieces come from the server; this file only maps and sums them.

/** Build statuses in their order of progress. */
export const ASSEMBLY_STATUSES: readonly AssemblyStatus[] = ['Collecting parts', 'Ready to build', 'In build', 'Completed']
export type ColumnKey = 'collecting' | 'ready' | 'building' | 'done'
export const COLUMN_KEY: Record<AssemblyStatus, ColumnKey> = { 'Collecting parts': 'collecting', 'Ready to build': 'ready', 'In build': 'building', Completed: 'done' }
export const STATUS_TONE: Record<AssemblyStatus, QualityTone> = { 'Collecting parts': 'purple', 'Ready to build': 'blue', 'In build': 'amber', Completed: 'green' }
/** A matrix cell's and the Director's chip text. */
export const SHORT_STATUS: Record<AssemblyStatus, string> = { 'Collecting parts': 'Collecting', 'Ready to build': 'Ready', 'In build': 'In build', Completed: 'Completed' }
/** A Status filter value next to the four statuses: assemblies carrying the red issue flag. */
export const WITH_ISSUE = 'With issue'

/** Kit bar buckets: OK first, then the pieces closest to coming back. */
export type KitSegment = 'ok' | 'awaiting' | 'issue' | 'rework' | 'rejected' | 'reordered' | 'inHouse' | 'notDelivered' | 'changed'
export const PENDING_ORDER: readonly AssemblyPendingLabel[] = ['Awaiting inspection', 'Issue raised', 'In rework', 'Rejected · awaiting PPC', 'Re-ordered', 'In-house', 'Not delivered yet', 'Quantity changed']
export const PENDING_SEGMENT: Record<AssemblyPendingLabel, KitSegment> = {
  'Awaiting inspection': 'awaiting', 'Issue raised': 'issue', 'In rework': 'rework', 'Rejected · awaiting PPC': 'rejected', 'Re-ordered': 'reordered', 'In-house': 'inHouse', 'Not delivered yet': 'notDelivered', 'Quantity changed': 'changed',
}
export const PENDING_TONE: Record<AssemblyPendingLabel, QualityTone> = {
  'Awaiting inspection': 'blue', 'Issue raised': 'red', 'In rework': 'amber', 'Rejected · awaiting PPC': 'red', 'Re-ordered': 'purple', 'In-house': 'neutral', 'Not delivered yet': 'neutral', 'Quantity changed': 'neutral',
}
/** "2 In rework"; in-house pieces are simply "In-house". */
export const pendingText = (pending: AssemblyPending) => pending.label === 'In-house' ? 'In-house' : `${pending.pieces} ${pending.label}`

export interface StackSegment { key: KitSegment; label: string; count: number }

/** A part never counts more OK pieces than every machine of the order needs. */
export const okOf = (part: Pick<AssemblyBoardPart, 'okCount' | 'required'>) => Math.max(0, Math.min(part.okCount, part.required))

/** Pending pieces over a set of parts, summed per label in PENDING_ORDER; empty labels are left out. */
export function pendingTotals(parts: readonly Pick<AssemblyBoardPart, 'pending'>[]): AssemblyPending[] {
  const totals = new Map<AssemblyPendingLabel, number>()
  for (const part of parts) for (const item of part.pending) totals.set(item.label, (totals.get(item.label) ?? 0) + item.pieces)
  return PENDING_ORDER.filter((label) => (totals.get(label) ?? 0) > 0).map((label) => ({ label, pieces: totals.get(label)! }))
}

/** The kit bar of an assembly or a single part: OK pieces, then each pending reason. */
export function kitSegments(parts: readonly Pick<AssemblyBoardPart, 'okCount' | 'required' | 'pending'>[]): StackSegment[] {
  const ok = parts.reduce((sum, part) => sum + okOf(part), 0)
  return [{ key: 'ok', label: 'OK', count: ok }, ...pendingTotals(parts).map((item) => ({ key: PENDING_SEGMENT[item.label], label: item.label, count: item.pieces }))]
}

/** The Director's bar for one assembly. */
export const readinessSegments = (row: Pick<ProjectAssembly, 'ok' | 'awaiting' | 'rework' | 'rejected' | 'reordered' | 'notDelivered'>): StackSegment[] => [
  { key: 'ok', label: 'OK', count: row.ok },
  { key: 'awaiting', label: 'Awaiting inspection', count: row.awaiting },
  { key: 'rework', label: 'In rework', count: row.rework },
  { key: 'rejected', label: 'Rejected · awaiting PPC', count: row.rejected },
  { key: 'reordered', label: 'Re-ordered', count: row.reordered },
  { key: 'notDelivered', label: 'Not delivered', count: row.notDelivered },
]

export const openIssuesOf = (assembly: Pick<AssemblyBoardAssembly, 'parts'>) => assembly.parts.flatMap((part) => part.openIssues)

/**
 * Where the pieces of open issues are. They are with Quality until inspected; after a Rework or Reject
 * the issue stays open until the machine has its pieces again, but they have moved on, so they are
 * only "not OK yet" (the part's pending chips say where).
 */
export function issuePiecesText(parts: readonly Pick<AssemblyBoardPart, 'okCount' | 'required' | 'pending' | 'openIssues'>[]) {
  const flagged = parts.filter((part) => part.openIssues.length > 0)
  const withQuality = flagged.reduce((sum, part) => sum + part.pending.reduce((total, item) => total + (item.label === 'Issue raised' ? item.pieces : 0), 0), 0)
  const notOk = flagged.reduce((sum, part) => sum + part.required - okOf(part), 0) - withQuality
  const text = [withQuality > 0 && `${pcs(withQuality)} back with Quality`, notOk > 0 && `${pcs(notOk)} not OK yet`].filter(Boolean).join(' · ')
  return text || `${pcs(flagged.reduce((sum, part) => sum + part.openIssues.reduce((total, issue) => total + issue.pieces, 0), 0))} sent back`
}

/** Open issues raised from one machine's build. */
export const issuesOn = (assembly: Pick<AssemblyBoardAssembly, 'parts'>, serial: number) =>
  assembly.parts.flatMap((part) => part.openIssues.filter((issue) => issue.serial === serial).map((issue) => ({ ...issue, partNo: part.partNo })))

/** Why a machine building the assembly cannot complete it yet, or null when it can (or is not building). */
export function cellBlock(assembly: Pick<AssemblyBoardAssembly, 'parts'>, cell: Pick<AssemblyCell, 'serial' | 'status' | 'canComplete'>): string | null {
  if (cell.status !== 'In build' || cell.canComplete) return null
  const own = issuesOn(assembly, cell.serial)
  if (own.length) return `${own.length === 1 ? 'Open issue' : `${own.length} open issues`} · ${pcs(own.reduce((sum, issue) => sum + issue.pieces, 0))} back with Quality`
  return 'No complete kit left for this machine'
}

/** Raise issue sends approved pieces back, so a part needs some; an assembly every machine built takes no more issues. */
export const canRaiseIssue = (assembly: Pick<AssemblyBoardAssembly, 'status'>, part: Pick<AssemblyBoardPart, 'okCount'>) =>
  assembly.status !== 'Completed' && part.okCount > 0

/** Where an issue can come from: a machine building the assembly (up to the pieces it holds), or the kit pool. */
export interface IssueSource { serial?: number; label: string; max: number }
export function issueSources(assembly: Pick<AssemblyBoardAssembly, 'serials' | 'status'>, part: Pick<AssemblyBoardPart, 'okCount' | 'quantity' | 'openIssues'>): IssueSource[] {
  const building = assembly.serials.filter((cell) => cell.status === 'In build').map((cell) => {
    const held = part.openIssues.filter((issue) => issue.serial === cell.serial).reduce((sum, issue) => sum + issue.pieces, 0)
    return { serial: cell.serial, label: cell.name, max: Math.max(0, Math.min(part.okCount, part.quantity - held)) }
  })
  const pool = assembly.status !== 'Completed' && assembly.serials.some((cell) => cell.status !== 'In build' && cell.status !== 'Completed')
  return [...building, ...(pool ? [{ label: 'Kit pool', max: part.okCount }] : [])].filter((source) => source.max > 0)
}

/** The KPI strip: machine builds per status across the assemblies, and open issues with where their pieces are. */
export function assemblyKpis(assemblies: readonly AssemblyBoardAssembly[]) {
  const cells = assemblies.flatMap((assembly) => assembly.serials)
  const count = (status: AssemblyStatus) => cells.filter((cell) => cell.status === status).length
  return {
    builds: cells.length,
    collecting: count('Collecting parts'), ready: count('Ready to build'), building: count('In build'), completed: count('Completed'),
    flagged: cells.filter((cell) => cell.issue).length,
    issues: assemblies.flatMap(openIssuesOf).length, issueDetail: issuePiecesText(assemblies.flatMap((assembly) => assembly.parts)),
  }
}
