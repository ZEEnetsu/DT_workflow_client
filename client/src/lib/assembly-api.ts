import type { AssemblyBoard, AssemblyBoardAssembly } from '../domain/types'

/** A failed assembly request; `status` 409 means the board changed (or the assembly is completed), so reload it. */
export class AssemblyRequestError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}

async function checked(response: Response) {
  if (response.ok) return response
  const body = await response.json().catch(() => null)
  throw new AssemblyRequestError(body?.error ?? `Request failed (${response.status}).`, response.status)
}

/** Every assembly of the active orders, with its kit of MFG parts and one cell per machine. */
export async function getAssemblyBoard(): Promise<AssemblyBoard> {
  return checked(await fetch('/api/assembly/board', { credentials: 'same-origin' })).then((response) => response.json())
}

const post = async (path: string, body: unknown): Promise<{ assembly: AssemblyBoardAssembly }> =>
  checked(await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).then((response) => response.json())

/** One machine's Start build (while a kit is free) or Complete (building, holding no issue, a kit left for it). `revision` is that build's revision. */
export const changeBuild = (machineCode: string, assemblyCode: string, serial: number, body: { action: 'start' | 'complete'; revision: number }) =>
  post(`/api/assembly/builds/${encodeURIComponent(machineCode)}/${encodeURIComponent(assemblyCode)}/${serial}`, body)

/** Sends approved pieces of a part back to Quality with a remark; `serial` names the machine they came out of (none: the kit pool). */
export const raiseIssue = (partId: string, body: { qualityRevision: number; pieces: number; remark: string; serial?: number }) =>
  post(`/api/assembly/parts/${encodeURIComponent(partId)}/issues`, body)
