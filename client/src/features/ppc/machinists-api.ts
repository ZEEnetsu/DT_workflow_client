import type { Machinist } from '../../domain/types'
import type { RecordEvent } from '../../shared/components/ui'
import { cleanMachinist, type MachinistFields } from '../../domain/machinist-fields'

export interface MachinistEvent extends RecordEvent { machinistId: string }
export interface MachinistRoster { machinists: Machinist[]; history: MachinistEvent[] }

async function request(path = '', method = 'GET', body?: unknown) {
  const response = await fetch(`/api/machinists${path}`, { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  const result = await response.json().catch(() => null)
  if (!response.ok) throw new Error(result?.error ?? `Machinist request failed (${response.status}).`)
  return result
}
const at = (machinist: Machinist, suffix = '') => `/${encodeURIComponent(machinist.id)}${suffix}`

export const listMachinists = (): Promise<MachinistRoster> => request()
export const addMachinist = (fields: MachinistFields): Promise<Machinist> => request('', 'POST', cleanMachinist(fields))
export const updateMachinist = (machinist: Machinist, fields: MachinistFields): Promise<Machinist> => request(at(machinist), 'PUT', { ...cleanMachinist(fields), revision: machinist.revision ?? 0 })
export const removeMachinist = (machinist: Machinist): Promise<Machinist> => request(at(machinist), 'DELETE')
export const restoreMachinist = (machinist: Machinist): Promise<Machinist> => request(at(machinist, '/restore'), 'POST')
