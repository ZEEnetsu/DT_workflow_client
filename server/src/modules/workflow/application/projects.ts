import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type pg from 'pg'
import type { AuthContext } from '../../identity/application/identity-service.js'
import { DomainError } from '../../../shared/domain/errors.js'
import { orderKey } from '../../../shared/domain/orders.js'
import { cleanCode, cleanLine, dueDayIssue, hasHidden, LIMITS, lineIssue, reasonIssue, wholeIssue } from '../../../shared/domain/input-rules.js'
import { day, email, gstin, issuesText, line, money, optional, phone, reason, text } from '../../../shared/domain/input-schemas.js'
import { copiesForOrder, copyModelParts } from './design.js'
import { MAX_MACHINES, serialNames } from './machine-count.js'
import { designPartsOf, modelOf, ordersOf, SERIAL_PREFIX, serialLabel, suggestPrefix } from './models.js'
import { withLockedState, type MachineRecord, type ModelRecord, type OrderPause, type WorkflowState } from './state.js'
import { lifecycleOf, openHold } from './order-status.js'
import { activeWorkOn } from './machine-plan.js'
import { notify } from '../../notifications/application/notify.js'
import { handoffs } from '../../notifications/domain/handoffs.js'

const canonical = (value: unknown) => JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : item)
const MODEL_CODE = /^(?!0000)\d{4}$/
const MODEL_CODE_ISSUE = 'Model code must be four digits, from 0001 to 9999.'
export { issuesText }
/** A line the Director may leave blank until publishing; once typed it follows the line rules. */
const blankOr = (label: string, options: { min?: number; max?: number }) => z.string().superRefine((value, context) => {
  const message = cleanLine(value) || hasHidden(value) ? lineIssue(label, value, options) : undefined
  if (message) context.addIssue({ code: 'custom', message })
}).transform(cleanLine)
/**
 * Who the order is for: a client (name and a phone or email to publish) or Denso Tech itself. An internal order
 * keeps no client details; a client order stores no `kind`, as orders saved before internal orders existed.
 */
const clientFields = z.object({
  kind: z.enum(['client', 'internal']).default('client'),
  name: blankOr('Client name', { min: 2 }).default(''), company: line('Company name').default(''), email: email('Email').default(''),
  phone: phone('Phone number').default(''), gst: gstin().default(''), address: text('Address').default(''),
}).strict().transform(({ kind, ...client }) => kind === 'internal' ? { kind: 'internal' as const, name: '', company: '', email: '', phone: '', gst: '', address: '' } : client)
const prefix = z.string().transform(cleanCode).refine((value) => SERIAL_PREFIX.test(value), 'Use 2 to 6 letters or digits for the serial prefix, starting with a letter.')
const machineCount = z.number().superRefine((value, context) => { const message = wholeIssue(value, { label: 'Machine count', min: 1, max: MAX_MACHINES }); if (message) context.addIssue({ code: 'custom', message }) })
/**
 * `code` and `name` are the MODEL's: a project is an order of a model. The delivery date is checked as a real day
 * here and as a due day (not past, at most three years ahead) when it is new or changed, so an order saved long
 * ago keeps saving with its date.
 */
export const projectFields = z.object({
  code: z.string().refine((value) => MODEL_CODE.test(value), MODEL_CODE_ISSUE), name: line('Model name', { min: 2 }),
  expectedDeliveryDate: optional(day('Expected delivery date')).default(''), estimatedBudget: optional(money('Estimated budget', LIMITS.budget)).default(''),
  client: clientFields,
}).strict()
/**
 * A new order: of a new model (its code, name and serial prefix; optionally a copy of another model's parts
 * list), or of an existing model (`code` names it; its name and prefix stay as they are).
 */
export const projectCreate = projectFields.extend({
  publish: z.boolean().optional(),
  modelMode: z.enum(['new', 'existing']).default('new'),
  serialPrefix: prefix.optional(),
  machineCount: machineCount.default(1),
  copyFrom: z.string().refine((value) => MODEL_CODE.test(value), 'Choose the model to copy.').optional(),
}).strict()
/** Changing the model code asks for the warning to be confirmed and a reason for the history. */
export const projectEdit = projectFields.extend({ revision: z.number().int().nonnegative(), confirmCodeChange: z.boolean().optional(), reason: reason('Reason for the code change').optional(), serialPrefix: prefix.optional() }).strict()
/** A delivery date the Director typed now: today or later, at most about three years ahead. */
function checkNewDelivery(value: string, before?: string) {
  const message = value && value !== (before ?? '') ? dueDayIssue(value, 'Expected delivery date') : undefined
  if (message) throw new DomainError('invalid', message)
}
export function publishIssues(project: MachineRecord) {
  const client = project.client
  const clientIssues = client?.kind === 'internal' ? [] : [!client?.name && 'Client name', !client?.email && !client?.phone && 'Client phone or email']
  return [!project.expectedDeliveryDate && 'Expected delivery date', !project.estimatedBudget && 'Estimated budget', ...clientIssues].filter(Boolean) as string[]
}
/** All other teams see of an order's client: its company, or that the order is internal. */
export const clientTag = (order: Pick<MachineRecord, 'client'>): { company?: string; internal?: true } =>
  order.client?.kind === 'internal' ? { internal: true } : order.client?.company ? { company: order.client.company } : {}
export function codeLocked(state: WorkflowState, project: MachineRecord) {
  const model = project.modelCode ?? project.code
  return !!project.codeLocked || state.parts.some((part) => part.machineCode === project.code) || !!state.importedFiles[project.code]
    || !!modelOf(state, model)?.codeLocked || designPartsOf(state, model).length > 0 || !!state.importedFiles[model]
}
/** A model's serials are fixed once any of its machines started building an assembly. */
export const prefixLocked = (state: WorkflowState, modelCode: string) => {
  const orders = new Set(ordersOf(state, modelCode).map((order) => order.code))
  return Object.values(state.assemblyBuilds ?? {}).some((build) => orders.has(build.machineCode))
}
/** A project as the Director sees it: an order of its model, with its machines' names (1-BPM5069…). */
export function viewProject(state: WorkflowState, project: MachineRecord) {
  const model = project.modelCode ? modelOf(state, project.modelCode) : undefined
  const serials = project.serials ?? [1]
  return {
    ...project, revision: project.revision ?? 0, codeLocked: codeLocked(state, project), machineCount: serials.length,
    ...(model ? { serialPrefix: model.serialPrefix, machineNames: serials.map((serial) => serialLabel(model.serialPrefix, model.code, serial)), prefixLocked: prefixLocked(state, model.code), modelOrders: ordersOf(state, model.code).length } : {}),
  }
}
/** Every model with its orders, for the Director's wizard and list. */
export function modelsView(state: WorkflowState) {
  return (state.models ?? []).map((model) => ({
    code: model.code, name: model.name, serialPrefix: model.serialPrefix, lastSerial: model.lastSerial, nextOrderNo: model.lastOrderNo + 1,
    prefixLocked: prefixLocked(state, model.code), parts: designPartsOf(state, model.code).length, ...(model.copiedFrom ? { copiedFrom: model.copiedFrom } : {}),
    orders: ordersOf(state, model.code).map((order) => ({ code: order.code, orderNo: order.orderNo ?? 1, status: order.status, company: order.client?.company ?? '', ...clientTag(order), machines: order.serials?.length ?? 1 })),
  }))
}

/** Project history shows the fields people set, never the record's own bookkeeping. */
const HIDDEN = ['revision', 'updatedAt', 'projectId', 'modelCode', 'orderNo', 'serials', 'createdAt', 'publishedAt', 'completedAt', 'codeLocked', 'phasePlan', 'pauses']
const range = (from: number, count: number) => Array.from({ length: count }, (_, index) => from + index)

/** A deleted or completed order leaves the machine plan, so work still on a machine would be stranded there. */
function assertNoMachineWork(state: WorkflowState, code: string) {
  const busy = activeWorkOn(state, code)
  if (busy.length) throw new DomainError('conflict', `Machine work is running or paused on ${busy.slice(0, 3).join(', ')}${busy.length > 3 ? ` and ${busy.length - 3} more` : ''}. Ask the shop floor to stop or finish it first.`)
}

/** The Director's pause actions: hold and resume an Active order, delete any order and restore it. */
export const PAUSE_ACTIONS = ['hold', 'resume', 'delete', 'restore'] as const
export type PauseAction = (typeof PAUSE_ACTIONS)[number]
const isPauseAction = (action: string): action is PauseAction => (PAUSE_ACTIONS as readonly string[]).includes(action)
/** Hold and delete say why (hold reasons reach the teams, delete reasons stay with the Director); resume and restore need none. */
const pausePayload = z.object({ revision: z.number().int().nonnegative(), reason: reason().optional() }).strict()

/**
 * Nothing about the order changes but its status and its pauses, so Resume and Restore carry on where it left off:
 * a hold returns to Active, a delete to the stage it was deleted from (a deleted hold comes back on hold).
 */
export function pauseOrder(order: MachineRecord, action: PauseAction, why: string | undefined, actor: string, now: string): MachineRecord {
  const pauses = order.pauses ?? []
  const close = (kind: OrderPause['kind']) => pauses.map((pause) => pause.kind === kind && !pause.endedAt ? { ...pause, endedAt: now, endedBy: actor } : pause)
  const required = () => { if (!why) throw new DomainError('invalid', reasonIssue('', 'Reason')!); return why }
  switch (action) {
    case 'hold':
      if (order.status !== 'Active') throw new DomainError('conflict', 'Only an active order can be put on hold.')
      return { ...order, status: 'On hold', pauses: [...pauses, { kind: 'hold', from: 'Active', at: now, by: actor, reason: required() }] }
    case 'resume':
      if (order.status !== 'On hold') throw new DomainError('conflict', 'This order is not on hold.')
      return { ...order, status: 'Active', pauses: close('hold') }
    case 'delete':
      if (order.status === 'Deleted') throw new DomainError('conflict', 'This order is already deleted.')
      return { ...order, status: 'Deleted', pauses: [...pauses, { kind: 'delete', from: order.status, at: now, by: actor, reason: required() }] }
    case 'restore':
      if (order.status !== 'Deleted') throw new DomainError('conflict', 'This order is not deleted.')
      return { ...order, status: lifecycleOf(order), pauses: close('delete') }
  }
}

const AUDIT_REASON: Record<PauseAction, (why?: string) => string> = {
  hold: (why) => `Put on hold: ${why}`, resume: () => 'Project resumed', delete: (why) => `Deleted: ${why}`, restore: () => 'Project restored',
}

export async function changeProject(pool: pg.Pool, auth: AuthContext, action: 'create' | 'edit' | 'publish' | 'complete' | PauseAction, code: string, raw: unknown) {
  return withLockedState(pool, async (state, _, client) => {
    const before = state.machines.find((machine) => machine.code === code)
    if (action !== 'create' && !before) throw new DomainError('not_found', 'Project not found.')
    const now = new Date().toISOString()
    let next: MachineRecord
    let models = state.models ?? []
    let parts = state.parts
    let designParts = state.designParts ?? []
    const extra: { field: string; before: unknown; after: unknown }[] = []
    let codeReason: string | undefined
    let auditReason: string | undefined
    const putModel = (model: ModelRecord, previous = model.code) => { models = [...models.filter((item) => item.code !== previous), model].sort((a, b) => a.code.localeCompare(b.code)) }
    const prefixTaken = (value: string, own?: string) => models.some((model) => model.serialPrefix === value && model.code !== own)

    if (action === 'create') {
      const parsed = projectCreate.safeParse(raw)
      if (!parsed.success) throw new DomainError('invalid', issuesText(parsed.error))
      const input = parsed.data
      checkNewDelivery(input.expectedDeliveryDate)
      let model: ModelRecord
      if (input.modelMode === 'existing') {
        const found = modelOf(state, input.code)
        if (!found) throw new DomainError('not_found', 'Choose an existing model.')
        model = { ...found, lastOrderNo: found.lastOrderNo + 1, lastSerial: found.lastSerial + input.machineCount }
        if (orderKey(found.code, model.lastOrderNo).length > 8) throw new DomainError('conflict', 'This model has reached its last order number.')
      } else {
        if (modelOf(state, input.code) || state.machines.some((item) => item.code === input.code)) throw new DomainError('conflict', 'This model code is already in use.')
        const serialPrefix = input.serialPrefix ?? suggestPrefix(input.name, new Set(models.map((item) => item.serialPrefix)), input.code)
        if (prefixTaken(serialPrefix)) throw new DomainError('conflict', `Serial prefix ${serialPrefix} is already used by another model.`)
        const source = input.copyFrom ? modelOf(state, input.copyFrom) : undefined
        if (input.copyFrom && !source) throw new DomainError('not_found', 'Choose the model to copy.')
        model = { code: input.code, name: input.name, serialPrefix, lastSerial: input.machineCount, lastOrderNo: 1, revision: 1, createdAt: now, createdBy: auth.displayName, ...(source ? { copiedFrom: source.code } : {}) }
        // A variant starts from a copy of another model's parts list, renumbered to the new code; drawings are reused.
        if (source) designParts = [...designParts, ...copyModelParts(state, source.code, model.code)]
        extra.push({ field: 'serialPrefix', before: null, after: serialPrefix }, ...(source ? [{ field: 'copiedFrom', before: null, after: `${source.code} · ${source.name}` }] : []))
      }
      putModel(model)
      const serials = range(model.lastSerial - input.machineCount + 1, input.machineCount)
      next = {
        projectId: randomUUID(), code: orderKey(model.code, model.lastOrderNo), modelCode: model.code, orderNo: model.lastOrderNo, serials,
        name: model.name, client: input.client, expectedDeliveryDate: input.expectedDeliveryDate, estimatedBudget: input.estimatedBudget,
        status: 'Draft', revision: 1, createdAt: now, updatedAt: now,
        // A new batch starts with its own copy of the Director's default phase plan.
        ...(state.phasePlanDefault ? { phasePlan: { ...state.phasePlanDefault } } : {}),
      }
      extra.push({ field: 'Machines', before: null, after: `${serials.length} (${serialNames(model.serialPrefix, model.code, serials)})` })
      // The new order starts with its own copy of the model's parts list, ready to plan.
      parts = [...parts, ...copiesForOrder({ ...state, designParts }, next)]
      if (input.publish) {
        if (!auth.permissions.includes('projects:publish')) throw new DomainError('forbidden', 'Missing permission: projects:publish.')
        const missing = publishIssues(next)
        if (missing.length) throw new DomainError('invalid', `Required before publishing: ${missing.join(', ')}.`)
        next = { ...next, status: 'Active', publishedAt: now }
      }
    } else if (action === 'edit') {
      const parsed = projectEdit.safeParse(raw)
      if (!parsed.success) throw new DomainError('invalid', issuesText(parsed.error))
      const input = parsed.data
      if (input.revision !== (before!.revision ?? 0)) throw new DomainError('conflict', 'Project changed. Reload before saving.')
      if (before!.status === 'Deleted') throw new DomainError('conflict', 'Restore the order before editing it.')
      checkNewDelivery(input.expectedDeliveryDate, before!.expectedDeliveryDate)
      const model = modelOf(state, before!.modelCode ?? before!.code)
      if (!model) throw new DomainError('not_found', 'Model not found.')
      let changed: ModelRecord = model
      // The model's code moves with its only order while nothing is numbered after it yet.
      if (input.code !== model.code) {
        if (ordersOf(state, model.code).length > 1 || (before!.orderNo ?? 1) !== 1) throw new DomainError('conflict', 'An order keeps its model. Create the order under the other model instead.')
        if (state.machines.some((item) => item.code === input.code) || modelOf(state, input.code)) throw new DomainError('conflict', 'This model code is already in use.')
        if (codeLocked(state, before!)) throw new DomainError('conflict', 'Model code is locked after the first import.')
        if (!input.confirmCodeChange) throw new DomainError('invalid', 'Confirm the model-code warning before saving.')
        if (!input.reason) throw new DomainError('invalid', reasonIssue('', 'Reason for the code change')!)
        codeReason = input.reason
        changed = { ...changed, code: input.code }
      }
      if (input.name !== model.name) changed = { ...changed, name: input.name }
      if (input.serialPrefix && input.serialPrefix !== model.serialPrefix) {
        if (prefixLocked(state, model.code)) throw new DomainError('conflict', 'Machines of this model are being built, so its serial prefix can no longer change.')
        if (prefixTaken(input.serialPrefix, model.code)) throw new DomainError('conflict', `Serial prefix ${input.serialPrefix} is already used by another model.`)
        extra.push({ field: 'serialPrefix', before: model.serialPrefix, after: input.serialPrefix })
        changed = { ...changed, serialPrefix: input.serialPrefix }
      }
      if (changed !== model) putModel({ ...changed, revision: model.revision + 1 }, model.code)
      next = {
        ...before!, code: changed.code !== model.code ? changed.code : before!.code, modelCode: changed.code, name: changed.name,
        client: input.client, expectedDeliveryDate: input.expectedDeliveryDate, estimatedBudget: input.estimatedBudget,
        revision: (before!.revision ?? 0) + 1, updatedAt: now,
      }
      // Published orders keep what publishing required.
      const missing = next.status === 'Active' || next.status === 'On hold' ? publishIssues(next) : []
      if (missing.length) throw new DomainError('invalid', `An active order needs: ${missing.join(', ')}.`)
    } else if (isPauseAction(action)) {
      const parsed = pausePayload.safeParse(raw)
      if (!parsed.success) throw new DomainError('invalid', issuesText(parsed.error))
      if (parsed.data.revision !== (before!.revision ?? 0)) throw new DomainError('conflict', 'Project changed. Reload before saving.')
      if (action === 'delete') assertNoMachineWork(state, code)
      next = { ...pauseOrder(before!, action, parsed.data.reason, auth.displayName, now), revision: (before!.revision ?? 0) + 1, updatedAt: now }
      auditReason = AUDIT_REASON[action](parsed.data.reason)
    } else {
      const parsed = z.object({ revision: z.number().int().nonnegative() }).strict().safeParse(raw)
      if (!parsed.success) throw new DomainError('invalid', 'Provide the project revision.')
      if (parsed.data.revision !== (before!.revision ?? 0)) throw new DomainError('conflict', 'Project changed. Reload before saving.')
      if (action === 'publish') {
        if (before!.status !== 'Draft') throw new DomainError('conflict', 'Project is already published.')
        const missing = publishIssues(before!)
        if (missing.length) throw new DomainError('invalid', `Required before publishing: ${missing.join(', ')}.`)
      } else if (before!.status !== 'Active') throw new DomainError('conflict', 'Only active projects can be completed.')
      else assertNoMachineWork(state, code)
      next = { ...before!, status: action === 'publish' ? 'Active' : 'Completed', revision: (before!.revision ?? 0) + 1, updatedAt: now, ...(action === 'publish' ? { publishedAt: now } : { completedAt: now }) }
    }

    const changes = [...Object.keys(next).filter((key) => !HIDDEN.includes(key) && canonical(before?.[key as keyof MachineRecord] ?? null) !== canonical(next[key as keyof MachineRecord]))
      .map((field) => ({ field, before: before?.[field as keyof MachineRecord] ?? null, after: field === 'code' ? next.modelCode ?? next.code : next[field as keyof MachineRecord] })), ...extra]
    const event = { id: randomUUID(), projectId: next.projectId, machineCode: next.code, actor: auth.displayName, role: 'Director', at: now, reason: codeReason ? `Model code changed: ${codeReason}` : auditReason ?? `Project ${action}`, changes }
    await client.query('insert into workflow_events(id,part_id,actor_id,actor_name,role,reason,changes,created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, null, auth.userId, auth.displayName, 'Director', event.reason, JSON.stringify({ machineCode: next.code, changes }), event.at])
    const modelCode = next.modelCode ?? next.code
    if (isPauseAction(action)) await notify(client, handoffs.orderPaused(next, action, auth.displayName, lifecycleOf(before!), openHold(next)?.reason))
    else if (next.status !== before?.status && next.status === 'Active') await notify(client, handoffs.projectPublished(next, auth.displayName, designParts.some((part) => part.modelCode === modelCode)))
    if (next.status !== before?.status && next.status === 'Completed') {
      const stillOpen = state.machines.some((order) => order.code !== next.code && (order.modelCode ?? order.code) === modelCode && order.status !== 'Completed' && order.status !== 'Deleted')
      await notify(client, handoffs.projectCompleted(next, auth.displayName, !stillOpen))
    }
    const machines = before ? state.machines.map((item) => item === before ? next : item) : [...state.machines, next]
    // A model code change re-keys its only order (nothing refers to it yet: no parts, no imports).
    if (before && before.code !== next.code) parts = parts.map((part) => part.machineCode === before.code ? { ...part, machineCode: next.code } : part)
    const updated: WorkflowState = {
      ...state, machines, models, parts, designParts, audit: [event, ...state.audit],
      selectedMachineCode: state.selectedMachineCode === before?.code ? next.code : state.selectedMachineCode || (next.status !== 'Draft' ? next.code : ''),
    }
    return { state: updated, result: viewProject(updated, next) }
  })
}
