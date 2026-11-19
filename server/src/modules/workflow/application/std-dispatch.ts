import type { StdDispatch } from './state.js'

export const dispatchLineIds = (dispatch: StdDispatch) => dispatch.lineIds?.length ? dispatch.lineIds : [dispatch.lineId]
export const dispatchHasLine = (dispatch: StdDispatch, lineId: string) => dispatchLineIds(dispatch).includes(lineId)
