import type { Part, PartKind, Priority } from '../../domain/types'

export type ListView = PartKind | 'MERGED'

export function selectDesignerParts(parts: Part[], machineCode: string, view: ListView, search: string, priority: Priority | 'All priorities') {
  const list = parts.filter((part) => part.machineCode === machineCode && (view === 'MERGED' || part.kind === view))
  const query = search.trim().toLowerCase()
  const visible = list.filter((part) => {
    const matchesText = `${part.partNo} ${part.partName} ${part.assemblyName} ${part.material}`.toLowerCase().includes(query)
    return matchesText && (priority === 'All priorities' || part.priority === priority)
  })
  return { list, visible }
}
