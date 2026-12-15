import type { ShopMachine } from '../../domain/types'
import { machineRequest } from '../ppc/machine-plan-api'

/** One physical machine in the Director's machine directory: its own details and load, no part data. */
export interface ShopMachineEntry {
  id: string; code: string; type: ShopMachine['type']; status: ShopMachine['status']; setupMinutes: number; revision: number
  /** Quick machines (Surface grinder, Drilling, Welding, Tapping) have no fixed machinist. */
  quick: boolean
  /** Who runs it now (PPC's Machine settings); `removed` when that person was deleted from the directory. */
  machinist?: { id: string; code: string; name: string; removed?: boolean }
  openOperations: number
  createdAt: string; createdBy: string; updatedAt?: string; updatedBy?: string
}
export interface MachineDetails { code: string; type: ShopMachine['type']; setupMinutes: number }

export const listShopMachines = () => machineRequest<{ machines: ShopMachineEntry[] }>('/shop-machines')
/** The Director adds a machine; it has no machinist until PPC picks one in Machine settings. */
export const addShopMachine = (details: MachineDetails) => machineRequest<{ machines: ShopMachineEntry[]; id: string }>('/machine-plan/machines', 'POST', details)
/** The Director changes a machine's code, type or setup time; its revision guards the change. */
export const editShopMachine = (machine: Pick<ShopMachineEntry, 'id' | 'revision'>, details: MachineDetails) =>
  machineRequest<{ machines: ShopMachineEntry[] }>(`/machine-plan/machines/${encodeURIComponent(machine.id)}`, 'PUT', { ...details, revision: machine.revision })

/** Code: 2–30 letters, digits, spaces or hyphens, starting with a letter or digit (the server's rule). */
export function machineIssues(details: { code: string; setup: string }) {
  const issues: { code?: string; setup?: string } = {}
  const code = details.code.trim(), setup = Number(details.setup)
  if (!code) issues.code = 'Enter a machine code, such as CNC-1.'
  else if (code.length < 2 || code.length > 30 || !/^[A-Za-z0-9][A-Za-z0-9 -]*$/.test(code)) issues.code = 'Use 2–30 letters, digits, spaces or hyphens, such as CNC-1.'
  if (details.setup.trim() === '' || !Number.isInteger(setup) || setup < 0 || setup > 600) issues.setup = 'Enter whole minutes from 0 to 600.'
  return issues
}
