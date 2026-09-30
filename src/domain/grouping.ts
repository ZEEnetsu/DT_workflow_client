import type { Part } from './types'

export interface AssemblyGroup {
  key: string
  code: string
  name: string
  parts: Part[]
}

export function groupPartsByAssembly(parts: Part[]): AssemblyGroup[] {
  const groups = new Map<string, AssemblyGroup>()
  for (const part of parts) {
    const code = part.partNo.split('-')[1] ?? '—'
    const key = `${code}:${part.assemblyName}`
    const group = groups.get(key) ?? { key, code, name: part.assemblyName, parts: [] }
    group.parts.push(part)
    groups.set(key, group)
  }
  return [...groups.values()]
    .map((group) => ({ ...group, parts: [...group.parts].sort((a, b) => a.partNo.localeCompare(b.partNo)) }))
    .sort((a, b) => a.code.localeCompare(b.code) || a.name.localeCompare(b.name))
}
