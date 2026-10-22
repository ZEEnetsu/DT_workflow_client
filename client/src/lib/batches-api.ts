import type { Batch } from '../domain/types'

/** Every batch the account may pick: published ones for planning, active ones for Quality and Assembly. */
export async function getBatches(): Promise<Batch[]> {
  const response = await fetch('/api/batches', { credentials: 'same-origin' })
  const body = await response.json().catch(() => null)
  if (!response.ok) throw new Error(body?.error ?? `Could not load the batches (${response.status}).`)
  return body.batches
}
