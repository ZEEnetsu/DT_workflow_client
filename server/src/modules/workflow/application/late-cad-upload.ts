import type { DesignPart, WorkflowState } from './state.js'

export type CadFileType = 'STEP' | 'DXF'
/** `open` grants come from an approved drawing revision: they last until the slot is filled. */
export interface CadUploadGrant { types: CadFileType[]; expiresAt: string; open?: true }

const fieldOf = (type: CadFileType) => type === 'STEP' ? 'step' : 'dxf'
export const missingCadTypes = (part: Pick<DesignPart, 'step' | 'dxf'>): CadFileType[] =>
  (['STEP', 'DXF'] as const).filter((type) => !part[fieldOf(type)])

export function findCadPart(state: WorkflowState, modelCode: string, partNo: string): DesignPart {
  const matches = (state.designParts ?? []).filter((part) => part.modelCode === modelCode && part.partNo === partNo)
  if (matches.length !== 1) throw new Error(`Expected exactly one model part ${modelCode} / ${partNo}; found ${matches.length}. No grant was made.`)
  if (matches[0].kind !== 'MFG') throw new Error('Only MFG parts accept STEP and DXF files. No grant was made.')
  return matches[0]
}

/** A grant never permits replacing a saved file, even if the file arrived after the grant was issued. */
export function activeCadTypes(state: WorkflowState, part: DesignPart, now = new Date()): CadFileType[] {
  const grant = state.cadUploadGrants?.[part.id]
  const expires = Date.parse(grant?.expiresAt ?? '')
  if (!grant || !grant.open && (!Number.isFinite(expires) || expires <= now.getTime())) return []
  return missingCadTypes(part).filter((type) => grant.types.includes(type))
}

export function grantCadUpload(state: WorkflowState, part: DesignPart, now = new Date()): WorkflowState {
  const types = missingCadTypes(part)
  const expiresAt = new Date(now.getTime() + 60 * 60 * 1000).toISOString()
  return { ...state, cadUploadGrants: { ...state.cadUploadGrants, [part.id]: { types, expiresAt } } }
}

export function consumeCadUpload(state: WorkflowState, partId: string, type: CadFileType): WorkflowState {
  const grants = { ...state.cadUploadGrants }
  const grant = grants[partId]
  if (!grant) return state
  const types = grant.types.filter((item) => item !== type)
  if (types.length) grants[partId] = { ...grant, types }
  else delete grants[partId]
  return { ...state, cadUploadGrants: grants }
}
