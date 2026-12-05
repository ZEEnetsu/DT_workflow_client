import type { OperationQueue } from '../../domain/types'

/** One change to a batch's machinist plan; the server saves it at once. */
export type PlanAction =
  | { action: 'move'; key: string; to: number }
  | { action: 'pin'; key: string; pin: 'top' | 'bottom' | null }
  | { action: 'assign'; key: string; machinistId: string | null }

/** The plan changed under this page: reload before trying again. */
export class PlanConflict extends Error {}

export async function changePlan(code: string, revision: number, action: PlanAction): Promise<OperationQueue> {
  const response = await fetch(`/api/projects/${encodeURIComponent(code)}/operation-queue`, {
    method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...action, revision }),
  })
  const result = await response.json().catch(() => null)
  if (response.status === 409) throw new PlanConflict(result?.error ?? 'The operation plan changed. The list has been refreshed; try again.')
  if (!response.ok) throw new Error(result?.error ?? `The plan could not be saved (${response.status}).`)
  return result.queue as OperationQueue
}
