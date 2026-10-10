import type { Machinist } from '../../domain/types'
import type { RecordEvent } from '../../shared/components/ui'

export interface MachinistEvent extends RecordEvent { machinistId: string }
export interface MachinistRoster { machinists: Machinist[]; history: MachinistEvent[] }

async function request(path = '', method = 'GET', body?: unknown) {
  const response = await fetch(`/api/machinists${path}`, { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  const result = await response.json().catch(() => null)
  if (!response.ok) throw new Error(result?.error ?? `Machinist request failed (${response.status}).`)
  return result
}
export const listMachinists = (): Promise<MachinistRoster> => request()
export const addMachinist = (name: string, employeeId: string): Promise<Machinist> => request('', 'POST', { name: name.trim(), employeeId: employeeId.trim() })
export const removeMachinist = (machinist: Machinist): Promise<Machinist> => request(`/${encodeURIComponent(machinist.id)}`, 'DELETE')
