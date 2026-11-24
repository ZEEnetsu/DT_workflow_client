export const MATERIAL_UNITS = ['kg', 'gm', 'mm', 'cm', 'm', 'pcs'] as const
export type MaterialUnit = typeof MATERIAL_UNITS[number]

export type MaterialTerms =
  | { source: 'vendor' }
  | { source: 'house'; specification: string; quantity: number; unit: MaterialUnit; sizeNote?: string; expectedReturn?: number }

export interface VendorMailTerms {
  instruction: string
  materials: Record<string, MaterialTerms>
}

export function instructionWords(value: string): number {
  return value.trim() ? value.trim().split(/\s+/u).length : 0
}
