import { cleanLine, hasHidden, LIMITS, lineIssue, wholeIssue } from './input-rules.js'

/**
 * The parts-list rules a workbook row, a Designer sheet save and Add part all follow. The server enforces
 * them; the client runs the same checks for early feedback. This file is kept identical in
 * server/src/shared/domain/design-rules.ts and client/src/domain/design-rules.ts, and both test suites pin
 * the same cases. Labels are the workbook's column names, so a message reads the same everywhere.
 */

export const PRIORITIES = ['Urgent', 'High', 'Normal'] as const
export type DesignPriority = (typeof PRIORITIES)[number]

export type DesignTextKey = 'partName' | 'assemblyName' | 'material' | 'hardening' | 'surfaceTreatment' | 'drawnBy'
export type DesignKey = 'partNo' | 'priority' | 'quantity' | DesignTextKey

/** Text fields with their column names and caps; `min` 1 makes one required, `mfg` ones apply to MFG parts only. */
export const DESIGN_TEXT: readonly { key: DesignTextKey; label: string; min: number; max: number; mfg?: true }[] = [
  { key: 'partName', label: 'Part name', min: 1, max: LIMITS.name },
  { key: 'assemblyName', label: 'Assembly name', min: 1, max: LIMITS.shortText },
  { key: 'material', label: 'Material', min: 1, max: LIMITS.shortText },
  { key: 'hardening', label: 'Hardening', min: 0, max: LIMITS.shortText, mfg: true },
  { key: 'surfaceTreatment', label: 'Surface treatment', min: 0, max: LIMITS.shortText, mfg: true },
  { key: 'drawnBy', label: 'Drawn by', min: 0, max: LIMITS.shortText, mfg: true },
]

export interface DesignFields {
  kind: 'MFG' | 'STD'; partNo: string; partName: string; assemblyName: string; priority: string; quantity: unknown
  material: string; hardening: string; surfaceTreatment: string; drawnBy: string
}

/** A priority typed in any letter case, as stored: Urgent, High or Normal. */
export const priorityOf = (value: string): DesignPriority | undefined => PRIORITIES.find((item) => item.toLowerCase() === cleanLine(value).toLowerCase())
export const priorityIssue = (value: string) => priorityOf(value) ? undefined : 'Choose Urgent, High or Normal.'
/** Pieces of the part one machine needs. */
export const quantityIssue = (value: unknown) => wholeIssue(value, { label: 'Quantity', min: 1, max: LIMITS.quantity })

/** Part numbers belong to the model and read model–assembly–part: 5069-001-001. */
export function partNoIssue(value: string, modelCode: string): string | undefined {
  if (hasHidden(value)) return 'Part no. contains hidden characters. Retype it.'
  const partNo = cleanLine(value)
  if (!partNo) return 'Part no. is required.'
  if (!/^\d{4}-\d{3}-\d{3}$/.test(partNo)) return `Use the ${modelCode}-001-001 format (model–assembly–part).`
  if (partNo.slice(0, 4) !== modelCode) return `Part number must start with ${modelCode}, the selected model.`
  return undefined
}

/** Issues of the given fields (all by default), at most one per field. MFG-only details are not checked on STD parts. */
export function designIssues(part: DesignFields, modelCode: string, keys: readonly DesignKey[] = ['partNo', 'priority', 'quantity', ...DESIGN_TEXT.map((field) => field.key)]): { key: DesignKey; message: string }[] {
  const issues: { key: DesignKey; message: string }[] = []
  const add = (key: DesignKey, message: string | undefined) => { if (message) issues.push({ key, message }) }
  for (const key of keys) {
    if (key === 'partNo') add(key, partNoIssue(part.partNo, modelCode))
    else if (key === 'priority') add(key, priorityIssue(part.priority))
    else if (key === 'quantity') add(key, quantityIssue(part.quantity))
    else {
      const field = DESIGN_TEXT.find((item) => item.key === key)!
      if (!field.mfg || part.kind === 'MFG') add(key, lineIssue(field.label, part[key], field))
    }
  }
  return issues
}

/** Design fields as stored: text cleaned, the priority canonical, MFG-only details blank on STD parts. */
export function cleanDesign<T extends DesignFields>(part: T): T {
  const text = Object.fromEntries(DESIGN_TEXT.map(({ key, mfg }) => [key, mfg && part.kind !== 'MFG' ? '' : cleanLine(part[key])]))
  return { ...part, ...text, partNo: cleanLine(part.partNo), priority: priorityOf(part.priority) ?? part.priority }
}

/** The assembly number of a part number: 5069-001-002 → 001. */
export const assemblyCodeOf = (partNo: string) => partNo.split('-')[1] ?? ''
const nameKey = (name: string) => cleanLine(name).toLowerCase()

interface Numbered { partNo: string; assemblyName: string }
export interface AssemblyConflict { key: 'assemblyName' | 'partNo'; message: string }

/**
 * An assembly number has one name and a name one number, across the model's MFG and STD lists (names compare
 * ignoring letter case and spacing). Returns, for each of `parts` that clashes with another part (of `parts` or
 * `others`), the field that clashes and why.
 */
export function assemblyConflicts<T extends Numbered>(parts: readonly T[], others: readonly Numbered[] = []): Map<T, AssemblyConflict> {
  const namesOf = new Map<string, Map<string, Numbered>>()
  const codesOf = new Map<string, Map<string, Numbered>>()
  for (const part of [...others, ...parts]) {
    const code = assemblyCodeOf(part.partNo), name = nameKey(part.assemblyName)
    if (!code || !name) continue
    const names = namesOf.get(code) ?? new Map<string, Numbered>()
    if (!names.has(name)) names.set(name, part)
    namesOf.set(code, names)
    const codes = codesOf.get(name) ?? new Map<string, Numbered>()
    if (!codes.has(code)) codes.set(code, part)
    codesOf.set(name, codes)
  }
  const found = new Map<T, AssemblyConflict>()
  for (const part of parts) {
    const code = assemblyCodeOf(part.partNo), name = nameKey(part.assemblyName)
    if (!code || !name) continue
    const named = [...namesOf.get(code)!].find(([other]) => other !== name)?.[1]
    if (named) { found.set(part, { key: 'assemblyName', message: `Assembly ${code} is "${cleanLine(named.assemblyName)}" (${named.partNo}). Every part of an assembly takes the same name.` }); continue }
    const numbered = [...codesOf.get(name)!].find(([other]) => other !== code)?.[1]
    if (numbered) found.set(part, { key: 'partNo', message: `"${cleanLine(numbered.assemblyName)}" already uses assembly number ${assemblyCodeOf(numbered.partNo)} (${numbered.partNo}).` })
  }
  return found
}

/** assemblyConflicts for one part against the others. */
export const assemblyConflict = (part: Numbered, others: readonly Numbered[]): AssemblyConflict | undefined => assemblyConflicts([part], others).get(part)
