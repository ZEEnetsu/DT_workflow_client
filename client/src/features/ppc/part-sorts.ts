import { partPriority, requiredPieces } from '../../domain/model'
import type { Part } from '../../domain/types'
import type { SortColumn } from '../../shared/sheet/sort'

/** Batch priority, most urgent first. */
export const PRIORITY_ORDER = ['Urgent', 'High', 'Normal'] as const
/** A day column sorts by its ISO day (yyyy-mm-dd), so text order is date order. */
export const isoDay = (value?: string) => value?.slice(0, 10) || undefined

/**
 * How the part's own columns sort, alike on every PPC sheet. Sorted by any column a sheet shows one list without
 * assembly headings, and the Part cell names the assembly instead.
 */
export const partSorts = (): Record<string, SortColumn<Part>> => ({
  part: { value: (part) => part.partNo },
  priority: { value: (part) => partPriority(part), order: PRIORITY_ORDER },
  quantity: { value: (part) => part.quantity },
  batch: { value: (part) => requiredPieces(part) },
  assembly: { value: (part) => part.assemblyName },
  material: { value: (part) => part.material?.trim() },
  drawing: { value: (part) => part.drawing?.name },
})
