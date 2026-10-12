import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type pg from 'pg'
import type { AuthContext } from '../../identity/application/identity-service.js'
import { DomainError } from '../../../shared/domain/errors.js'
import { withLockedState, type MachineRecord, type WorkflowState } from './state.js'
import { notify } from '../../notifications/application/notify.js'
import { handoffs } from '../../notifications/domain/handoffs.js'

const canonical = (value: unknown) => JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : item)
const short = z.string().trim().max(160)
const date = z.string().refine((value) => !value || (/^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value), 'Enter a valid delivery date.')
export const projectFields = z.object({
  code: z.string().regex(/^\d{4}$/, 'Machine code must contain four digits.'), name: short.min(1),
  expectedDeliveryDate: date.default(''), estimatedBudget: z.string().trim().max(30).refine((v) => !v || (/^\d+(\.\d{1,2})?$/.test(v) && Number(v) > 0 && Number(v) <= 1e12), 'Enter a positive budget with up to two decimal places.').default(''),
  client: z.object({ name: short.default(''), company: short.default(''), email: z.union([z.literal(''), z.email()]).default(''), phone: z.string().trim().max(40).refine((v) => !v || /^[+\d][\d\s()+.-]{5,39}$/.test(v), 'Enter a valid phone number.').default(''), gst: z.string().trim().max(15).refine((v) => !v || /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(v), 'Enter a valid GST number.').default(''), address: z.string().trim().max(600).default('') }).strict(),
}).strict()
export const projectCreate = projectFields.extend({ publish: z.boolean().optional() }).strict()
export const projectEdit = projectFields.extend({ revision: z.number().int().nonnegative(), confirmCodeChange: z.boolean().optional() }).strict()
export function publishIssues(project: MachineRecord) {
  return [!project.expectedDeliveryDate && 'Expected delivery date', !project.estimatedBudget && 'Estimated budget', !project.client?.name && 'Client name', !project.client?.company && 'Company name', !project.client?.email && 'Client email', !project.client?.phone && 'Client phone'].filter(Boolean) as string[]
}
export function codeLocked(state: WorkflowState, project: MachineRecord) {
  return !!project.codeLocked || state.parts.some((part) => part.machineCode === project.code) || !!state.importedFiles[project.code]
}
export const viewProject = (state: WorkflowState, project: MachineRecord) => ({ ...project, revision: project.revision ?? 0, codeLocked: codeLocked(state, project) })

export async function changeProject(pool: pg.Pool, auth: AuthContext, action: 'create' | 'edit' | 'publish' | 'complete', code: string, raw: unknown) {
  return withLockedState(pool, async (state, _, client) => {
    const before = state.machines.find((machine) => machine.code === code)
    if (action !== 'create' && !before) throw new DomainError('not_found', 'Project not found.')
    let next: MachineRecord
    if (action === 'create' || action === 'edit') {
      const parsed = (action === 'create' ? projectCreate : projectEdit).safeParse(raw)
      if (!parsed.success) throw new DomainError('invalid', parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '))
      const { code: newCode, name, client: customer, expectedDeliveryDate, estimatedBudget } = parsed.data
      if (state.machines.some((item) => item.code === newCode && item !== before)) throw new DomainError('conflict', 'This machine code is already in use.')
      if (before && (raw as { revision: number }).revision !== (before.revision ?? 0)) throw new DomainError('conflict', 'Project changed. Reload before saving.')
      if (before && newCode !== before.code) {
        if (codeLocked(state, before)) throw new DomainError('conflict', 'Machine code is locked after the first import.')
        if (!(raw as { confirmCodeChange?: boolean }).confirmCodeChange) throw new DomainError('invalid', 'Confirm the machine-code warning before saving.')
      }
      next = { ...before, projectId: before?.projectId ?? randomUUID(), code: newCode, name, client: customer, expectedDeliveryDate, estimatedBudget, status: before?.status ?? 'Draft', revision: (before?.revision ?? 0) + 1, createdAt: before?.createdAt ?? new Date().toISOString(), updatedAt: new Date().toISOString() }
    } else {
      const parsed = z.object({ revision: z.number().int().nonnegative() }).strict().safeParse(raw)
      if (!parsed.success) throw new DomainError('invalid', 'Provide the project revision.')
      if (parsed.data.revision !== (before!.revision ?? 0)) throw new DomainError('conflict', 'Project changed. Reload before saving.')
      if (action === 'publish') {
        if (before!.status !== 'Draft') throw new DomainError('conflict', 'Project is already published.')
        const missing = publishIssues(before!)
        if (missing.length) throw new DomainError('invalid', `Required before publishing: ${missing.join(', ')}.`)
      } else if (before!.status !== 'Active') throw new DomainError('conflict', 'Only active projects can be completed.')
      next = { ...before!, status: action === 'publish' ? 'Active' : 'Completed', revision: (before!.revision ?? 0) + 1, updatedAt: new Date().toISOString(), ...(action === 'publish' ? { publishedAt: new Date().toISOString() } : { completedAt: new Date().toISOString() }) }
    }
    if (action === 'create' && (raw as { publish?: boolean }).publish) {
      if (!auth.permissions.includes('projects:publish')) throw new DomainError('forbidden', 'Missing permission: projects:publish.')
      const missing = publishIssues(next)
      if (missing.length) throw new DomainError('invalid', `Required before publishing: ${missing.join(', ')}.`)
      next = { ...next, status: 'Active', publishedAt: new Date().toISOString() }
    }
    const changes = Object.keys(next).filter((key) => !['revision', 'updatedAt'].includes(key) && canonical(before?.[key as keyof MachineRecord] ?? null) !== canonical(next[key as keyof MachineRecord])).map((field) => ({ field, before: before?.[field as keyof MachineRecord] ?? null, after: next[field as keyof MachineRecord] }))
    const event = { id: randomUUID(), projectId: next.projectId, machineCode: next.code, actor: auth.displayName, role: 'Director', at: new Date().toISOString(), reason: `Project ${action}`, changes }
    await client.query('insert into workflow_events(id,part_id,actor_id,actor_name,role,reason,changes,created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, null, auth.userId, auth.displayName, 'Director', event.reason, JSON.stringify({ machineCode: next.code, changes }), event.at])
    if (next.status !== before?.status && next.status === 'Active') await notify(client, handoffs.projectPublished(next, auth.displayName))
    if (next.status !== before?.status && next.status === 'Completed') await notify(client, handoffs.projectCompleted(next, auth.displayName))
    const machines = before ? state.machines.map((item) => item === before ? next : item) : [...state.machines, next]
    const updated = { ...state, machines, audit: [event, ...state.audit], selectedMachineCode: state.selectedMachineCode === before?.code ? next.code : state.selectedMachineCode || (next.status !== 'Draft' ? next.code : '') }
    return { state: updated, result: viewProject(updated, next) }
  })
}
