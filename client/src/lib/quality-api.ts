import type { AttachmentRef, Part, QualityBoard, QualityBoardPart, ReturnStatus, VerdictPayload } from '../domain/types'

/** A failed quality request; `status` 409 means the part changed or is locked, so reload before retrying. */
export class QualityRequestError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}

async function checked(response: Response) {
  if (response.ok) return response
  const body = await response.json().catch(() => null)
  throw new QualityRequestError(body?.error ?? `Request failed (${response.status}).`, response.status)
}

/** Every inspectable part across the active machines, with its lots and piece ledger. */
export async function getQualityBoard(): Promise<QualityBoard> {
  return checked(await fetch('/api/quality/board', { credentials: 'same-origin' })).then((response) => response.json())
}

/** Records (or corrects) the verdict on one lot. New photos go up as `photo:rework` / `photo:reject` files. */
export async function saveVerdict(partId: string, lotId: string, payload: VerdictPayload, photos: { rework: File[]; reject: File[] }): Promise<{ part: QualityBoardPart }> {
  const form = new FormData()
  form.append('payload', JSON.stringify(payload))
  for (const file of photos.rework) form.append('photo:rework', file)
  for (const file of photos.reject) form.append('photo:reject', file)
  return checked(await fetch(`/api/quality/parts/${encodeURIComponent(partId)}/lots/${encodeURIComponent(lotId)}/verdict`, { method: 'POST', credentials: 'same-origin', body: form }))
    .then((response) => response.json())
}

const post = async (path: string, body: unknown): Promise<{ part: Part }> =>
  checked(await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).then((response) => response.json())
const partPath = (partId: string) => `/api/quality/parts/${encodeURIComponent(partId)}`

/** PPC confirms Quality's returns on a lot: rework goes back to its vendor and PO, rejects are re-ordered. No email is sent. */
export const confirmReturn = (partId: string, lotId: string, qualityRevision: number) =>
  post(`${partPath(partId)}/lots/${encodeURIComponent(lotId)}/confirm`, { qualityRevision })

/** Moves reworked pieces along At vendor, In transit / Delayed, Delivered; a move back needs a reason. */
export const setReworkStatus = (partId: string, reworkId: string, body: { qualityRevision: number; status: ReturnStatus; reason?: string }) =>
  post(`${partPath(partId)}/reworks/${encodeURIComponent(reworkId)}/status`, body)

/** Starts the waiting re-order (backlog plus any shortfall). `revision` is the part's sheet revision. */
export const startReorder = (partId: string, body: { qualityRevision: number; revision: number }) =>
  post(`${partPath(partId)}/reorder`, body)

/** Inspection photos load straight from the server so the browser can cache them. */
export const qualityPhotoUrl = (photo: Pick<AttachmentRef, 'id'>) => `/api/quality/photos/${encodeURIComponent(photo.id)}`
