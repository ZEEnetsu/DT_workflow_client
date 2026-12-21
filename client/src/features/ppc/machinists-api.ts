import type { Machinist } from '../../domain/types'
import type { RecordEvent } from '../../shared/components/ui'
import { orderedSkills } from '../../domain/machinist-fields'

export interface MachinistEvent extends RecordEvent { machinistId: string }
export interface MachinistRoster { machinists: Machinist[]; history: MachinistEvent[] }

async function request(path = '', method = 'GET', body?: unknown) {
  const response = await fetch(`/api/machinists${path}`, { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  const result = await response.json().catch(() => null)
  if (!response.ok) throw new Error(result?.error ?? `Machinist request failed (${response.status}).`)
  return result
}

export const listMachinists = (): Promise<MachinistRoster> => request()
/** PPC sets what a machinist can run; everything else comes from the Director's employee directory. */
export const setSkills = (machinist: Machinist, skills: readonly string[]): Promise<Machinist> =>
  request(`/${encodeURIComponent(machinist.id)}/skills`, 'PUT', { skills: orderedSkills(skills), revision: machinist.revision ?? 0 })
