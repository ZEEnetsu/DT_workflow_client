import { assemblyConflict, designIssues, type DesignKey } from '../../domain/design-rules'
import type { FieldIssue } from '../../domain/model'
import { modelCodeOf } from '../../domain/orders'
import type { Part } from '../../domain/types'

/** The Designer sheet's tracked field name for each design field. */
const FIELDS: Record<DesignKey, string> = {
  partNo: 'Part number', partName: 'Part name', assemblyName: 'Assembly', priority: 'Priority', quantity: 'Required quantity',
  material: 'Material', hardening: 'Hardening', surfaceTreatment: 'Surface treatment', drawnBy: 'Drawn by',
}

/**
 * The server's checks for a Designer sheet save, run on a pending row: only the fields it changes (an older stored
 * value never blocks a save), and one assembly name per assembly number across the model's lists, with every other
 * pending edit applied.
 */
export function designSheetIssues(candidate: Part, saved: Part, parts: readonly Part[]): FieldIssue[] {
  const changed = (Object.keys(FIELDS) as DesignKey[]).filter((key) => candidate[key] !== saved[key])
  const issues = designIssues(candidate, modelCodeOf(candidate.machineCode), changed).map(({ key, message }) => ({ field: FIELDS[key], message }))
  if (changed.includes('partNo') || changed.includes('assemblyName')) {
    const conflict = assemblyConflict(candidate, parts.filter((part) => part.id !== candidate.id && part.machineCode === candidate.machineCode))
    if (conflict) issues.push({ field: FIELDS[conflict.key], message: conflict.message })
  }
  return issues
}
