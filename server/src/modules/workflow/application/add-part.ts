import { randomUUID } from 'node:crypto'
import type pg from 'pg'
import { z } from 'zod'
import { assemblyConflict, cleanDesign, designIssues, PRIORITIES } from '../../../shared/domain/design-rules.js'
import { DomainError } from '../../../shared/domain/errors.js'
import type { AuthContext } from '../../identity/application/identity-service.js'
import { notify } from '../../notifications/application/notify.js'
import { handoffs } from '../../notifications/domain/handoffs.js'
import { dayOf, istDay } from '../../notifications/domain/time.js'
import { asPart, applyDesignChanges } from './design.js'
import { designPartsOf, modelOf, ordersOf } from './models.js'
import { isPublished } from './order-status.js'
import { validatePart, withLockedState, type DesignPart, type WorkflowState } from './state.js'

const pad = (value: number) => String(value).padStart(3, '0')
const text = (label: string) => z.string(`${label} must be text.`).max(1000, `${label} is too long.`)

/**
 * The workbook's required columns, plus the optional MFG details. The shape is checked here; the values follow
 * the same rules as an import row (design-rules.ts) and are stored cleaned.
 */
export const addPartPayload = z.object({
  kind: z.enum(['MFG', 'STD'], 'Choose MFG or STD.'),
  partNo: text('Part no.'), partName: text('Part name'), assemblyName: text('Assembly name'),
  priority: z.enum(PRIORITIES, 'Choose Urgent, High or Normal.'),
  quantity: z.number('Quantity must be a whole number.'),
  material: text('Material'),
  hardening: text('Hardening').default(''), surfaceTreatment: text('Surface treatment').default(''), drawnBy: text('Drawn by').default(''),
}).strict()

/** Each assembly of the model with its next free part number, and the next free assembly number. */
export function assembliesOf(state: WorkflowState, modelCode: string) {
  const found = new Map<string, { code: string; name: string; last: number }>()
  for (const part of designPartsOf(state, modelCode)) {
    const [, code, number] = part.partNo.split('-')
    if (!code) continue
    const entry = found.get(code) ?? { code, name: part.assemblyName, last: 0 }
    entry.last = Math.max(entry.last, Number(number) || 0)
    found.set(code, entry)
  }
  for (const part of state.stdCatalog ?? []) {
    if (part.modelCode !== modelCode) continue
    const [, code, number] = part.partNo.split('-')
    const entry = found.get(code)
    if (entry) entry.last = Math.max(entry.last, Number(number) || 0)
  }
  const assemblies = [...found.values()].sort((a, b) => a.code.localeCompare(b.code))
    .map(({ code, name, last }) => ({ code, name, nextPartNo: last < 999 ? `${modelCode}-${code}-${pad(last + 1)}` : null }))
  const highest = Math.max(0, ...assemblies.map((assembly) => Number(assembly.code) || 0), ...(state.stdCatalog ?? []).filter((part) => part.modelCode === modelCode).map((part) => Number(part.partNo.split('-')[1]) || 0))
  return { assemblies, nextAssemblyCode: highest < 999 ? pad(highest + 1) : null }
}

/**
 * Adds one part to a model's parts list as an import row would, and with it to every open order of the
 * model, so it then follows the normal sheet, drawing and PPC flow.
 */
export async function addPart(pool: pg.Pool, auth: AuthContext, modelCode: string, raw: unknown) {
  const parsed = addPartPayload.safeParse(raw)
  if (!parsed.success) throw new DomainError('invalid', parsed.error.issues[0]?.message ?? 'Invalid part.')
  if (parsed.data.kind === 'STD') throw new DomainError('forbidden', 'Electrical Head imports STD parts.')
  const issue = designIssues(parsed.data, modelCode)[0]
  if (issue) throw new DomainError('invalid', issue.message)
  const input = cleanDesign(parsed.data)
  const designer = auth.activeRole === 'designer' || (!auth.activeRole && auth.roles.includes('designer'))
  const role = designer ? 'Designer' : 'Director'
  return withLockedState(pool, async (state, _, client) => {
    const model = modelOf(state, modelCode)
    const published = ordersOf(state, modelCode).filter(isPublished)
    if (!model || !published.length) throw new DomainError('not_found', 'Publish the project before adding parts.')
    const code = input.partNo.split('-')[1] ?? ''
    const onModel = designPartsOf(state, modelCode)
    if ((state.stdCatalog ?? []).some((part) => part.modelCode === modelCode && part.partNo === input.partNo)) throw new DomainError('conflict', `${input.partNo} already exists in the STD catalogue.`)
    if ((state.stdCatalog ?? []).some((part) => part.modelCode === modelCode && part.partNo.split('-')[1] === code) && !onModel.some((part) => part.partNo.split('-')[1] === code)) throw new DomainError('invalid', 'This assembly code is reserved for STD parts.')
    // An assembly number has one name, and a name one number, as the import enforces.
    const conflict = assemblyConflict(input, onModel)
    if (conflict) throw new DomainError('invalid', conflict.message)
    const sameCode = onModel.find((part) => part.partNo.split('-')[1] === code)
    const mfg = input.kind === 'MFG'
    const design: DesignPart = {
      id: randomUUID(), modelCode, kind: input.kind, partNo: input.partNo, partName: input.partName,
      assemblyName: sameCode?.assemblyName ?? input.assemblyName, priority: input.priority, quantity: input.quantity, material: input.material,
      hardening: mfg ? input.hardening : '', surfaceTreatment: mfg ? input.surfaceTreatment : '', drawnBy: mfg ? input.drawnBy : '',
      revision: 1,
    }
    validatePart(asPart(design), onModel.map(asPart))
    const at = new Date().toISOString()
    const applied = applyDesignChanges(state, [{ after: design }], at)
    const changes = [{ field: 'Part added', before: null, after: design.partNo }]
    const event = { id: randomUUID(), partId: design.id, modelCode, actor: auth.displayName, actorId: auth.userId, role, at, reason: '', changes }
    await client.query('insert into workflow_events(id,part_id,actor_id,actor_name,role,reason,changes,created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, design.id, auth.userId, auth.displayName, role, '', JSON.stringify(changes), at])
    // The other role hears about it once per model per day, with today's full list.
    const today = istDay(new Date())
    const addedToday = [...state.audit, event].filter((item) => item.role === role && dayOf(item.at) === today && (item.changes as { field: string }[] | undefined)?.[0]?.field === 'Part added')
      .map((item) => (item.changes as { after: string }[])[0].after).filter((partNo) => partNo.startsWith(`${modelCode}-`))
    await notify(client, handoffs.partsAdded({ code: published[0].code, name: model.name, model: true }, designer ? 'director' : 'designer', auth.displayName, addedToday, today), { refresh: true })
    const models = (applied.state.models ?? []).map((item) => item.code === modelCode ? { ...item, codeLocked: true } : item)
    const machines = applied.state.machines.map((item) => item.modelCode === modelCode ? { ...item, codeLocked: true } : item)
    return { state: { ...applied.state, models, machines, audit: [event, ...state.audit] }, result: { part: asPart(design) } }
  })
}
