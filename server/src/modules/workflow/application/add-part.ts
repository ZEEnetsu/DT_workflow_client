import { randomUUID } from 'node:crypto'
import type pg from 'pg'
import { z } from 'zod'
import { DomainError } from '../../../shared/domain/errors.js'
import type { AuthContext } from '../../identity/application/identity-service.js'
import { notify } from '../../notifications/application/notify.js'
import { handoffs } from '../../notifications/domain/handoffs.js'
import { dayOf, istDay } from '../../notifications/domain/time.js'
import { asPart, applyDesignChanges } from './design.js'
import { designPartsOf, modelOf, ordersOf } from './models.js'
import { validatePart, withLockedState, type DesignPart, type WorkflowState } from './state.js'

const pad = (value: number) => String(value).padStart(3, '0')
const required = (label: string, max: number) => z.string(`${label} is required.`).trim().min(1, `${label} is required.`).max(max, `${label} is too long.`)
const optional = z.string().trim().max(250).default('')

/** The workbook's required columns, plus the optional MFG details; the same limits as an import row. */
export const addPartPayload = z.object({
  kind: z.enum(['MFG', 'STD'], 'Choose MFG or STD.'),
  partNo: required('Part number', 40),
  partName: required('Part name', 250),
  assemblyName: required('Assembly name', 250),
  priority: z.enum(['Urgent', 'High', 'Normal'], 'Choose Urgent, High or Normal.'),
  quantity: z.number('Quantity must be a whole number of at least 1.').int('Quantity must be a whole number of at least 1.').min(1, 'Quantity must be a whole number of at least 1.').max(1_000_000),
  material: required('Material', 250),
  hardening: optional, surfaceTreatment: optional, drawnBy: optional,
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
  const assemblies = [...found.values()].sort((a, b) => a.code.localeCompare(b.code))
    .map(({ code, name, last }) => ({ code, name, nextPartNo: last < 999 ? `${modelCode}-${code}-${pad(last + 1)}` : null }))
  const highest = Math.max(0, ...assemblies.map((assembly) => Number(assembly.code) || 0))
  return { assemblies, nextAssemblyCode: highest < 999 ? pad(highest + 1) : null }
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * Adds one part to a model's parts list as an import row would, and with it to every open order of the
 * model, so it then follows the normal sheet, drawing and PPC flow.
 */
export async function addPart(pool: pg.Pool, auth: AuthContext, modelCode: string, raw: unknown) {
  const parsed = addPartPayload.safeParse(raw)
  if (!parsed.success) throw new DomainError('invalid', parsed.error.issues[0]?.message ?? 'Invalid part.')
  const input = parsed.data
  const designer = auth.roles.includes('designer')
  const role = designer ? 'Designer' : 'Director'
  return withLockedState(pool, async (state, _, client) => {
    const model = modelOf(state, modelCode)
    const published = ordersOf(state, modelCode).filter((order) => order.status !== 'Draft')
    if (!model || !published.length) throw new DomainError('not_found', 'Publish the project before adding parts.')
    const code = input.partNo.split('-')[1] ?? ''
    const onModel = designPartsOf(state, modelCode)
    // An assembly number has one name, and a name one number, as the import enforces.
    const sameCode = onModel.find((part) => part.partNo.split('-')[1] === code)
    if (sameCode && !sameName(sameCode.assemblyName, input.assemblyName)) throw new DomainError('invalid', `Assembly ${code} is "${sameCode.assemblyName}". Choose it from the list or use a new assembly number.`)
    const sameNameElsewhere = onModel.find((part) => sameName(part.assemblyName, input.assemblyName) && part.partNo.split('-')[1] !== code)
    if (sameNameElsewhere) throw new DomainError('invalid', `${sameNameElsewhere.assemblyName} already uses assembly number ${sameNameElsewhere.partNo.split('-')[1]}.`)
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
