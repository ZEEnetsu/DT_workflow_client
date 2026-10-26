import { randomUUID } from 'node:crypto'
import type pg from 'pg'
import { z } from 'zod'
import { DomainError } from '../../../shared/domain/errors.js'
import { wholeIssue } from '../../../shared/domain/input-rules.js'
import { issuesText } from '../../../shared/domain/input-schemas.js'
import type { AuthContext } from '../../identity/application/identity-service.js'
import { withLockedState, type MachineRecord, type WorkflowState } from './state.js'

/**
 * The Director's phase plan: whole days for each phase of a part's journey, in order. The clock starts when the
 * part joins the order's parts list, and each phase is due the plan's running total of days after that, so a
 * phase that runs late carries into every later one.
 */
export const PLAN_PHASES = ['drawing', 'rfq', 'vendor', 'po', 'received', 'quality', 'assembled'] as const
export type PlanPhase = (typeof PLAN_PHASES)[number]
export type PhasePlan = Record<PlanPhase, number>
export const MAX_PHASE_DAYS = 365
export const PHASE_LABEL: Record<PlanPhase, string> = { drawing: 'Drawing', rfq: 'RFQ sent', vendor: 'Vendor chosen', po: 'PO sent', received: 'Received', quality: 'Quality OK', assembled: 'Assembled' }

const phaseDays = (phase: PlanPhase) => z.unknown().superRefine((value, context) => {
  const message = wholeIssue(value, { label: `${PHASE_LABEL[phase]} days`, min: 0, max: MAX_PHASE_DAYS })
  if (message) context.addIssue({ code: 'custom', message })
}).transform((value) => value as number)
const planSchema = z.object(Object.fromEntries(PLAN_PHASES.map((phase) => [phase, phaseDays(phase)])) as Record<PlanPhase, ReturnType<typeof phaseDays>>).strict()
/** `makeDefault` also makes this plan the one new batches start with. */
export const phasePlanPayload = z.object({ days: planSchema, makeDefault: z.boolean().default(false) }).strict()

/** The plan an order is measured against: its own, else the Director's default; none means no delays are shown. */
export function planOf(state: WorkflowState, order: Pick<MachineRecord, 'phasePlan'>): { days: PhasePlan; source: 'batch' | 'default' } | undefined {
  if (order.phasePlan) return { days: order.phasePlan, source: 'batch' }
  return state.phasePlanDefault ? { days: state.phasePlanDefault, source: 'default' } : undefined
}

/** The plan in phase order, so stored copies compare and read the same. */
const ordered = (plan: PhasePlan): PhasePlan => Object.fromEntries(PLAN_PHASES.map((phase) => [phase, plan[phase]])) as PhasePlan
const samePlan = (a: PhasePlan | undefined, b: PhasePlan | undefined) => !!a && !!b && PLAN_PHASES.every((phase) => a[phase] === b[phase])
export const planTotal = (plan: PhasePlan) => PLAN_PHASES.reduce((sum, phase) => sum + plan[phase], 0)
/** "Drawing 2d · RFQ sent 1d · … (21 days in all)" for the project history. */
export const planText = (plan?: PhasePlan) => plan ? `${PLAN_PHASES.map((phase) => `${PHASE_LABEL[phase]} ${plan[phase]}d`).join(' · ')} (${planTotal(plan)} days in all)` : null

/** The Director sets one batch's plan, and optionally makes it the default for new batches. */
export async function setPhasePlan(pool: pg.Pool, auth: AuthContext, code: string, raw: unknown) {
  if (!auth.permissions.includes('projects:write')) throw new DomainError('forbidden', 'Missing permission: projects:write.')
  const parsed = phasePlanPayload.safeParse(raw)
  if (!parsed.success) throw new DomainError('invalid', issuesText(parsed.error))
  const plan = ordered(parsed.data.days as PhasePlan)
  const { makeDefault } = parsed.data
  return withLockedState(pool, async (state, _, client) => {
    const before = state.machines.find((machine) => machine.code === code)
    if (!before) throw new DomainError('not_found', 'Project not found.')
    const changes = [
      ...(samePlan(before.phasePlan, plan) ? [] : [{ field: 'phasePlan', before: planText(before.phasePlan), after: planText(plan) }]),
      ...(!makeDefault || samePlan(state.phasePlanDefault, plan) ? [] : [{ field: 'phasePlanDefault', before: planText(state.phasePlanDefault), after: planText(plan) }]),
    ]
    if (!changes.length) return { state, result: { plan: planOf(state, before)!, ...(state.phasePlanDefault ? { defaultDays: state.phasePlanDefault } : {}) } }
    const next: MachineRecord = { ...before, phasePlan: plan }
    const at = new Date().toISOString()
    const event = { id: randomUUID(), projectId: next.projectId, machineCode: code, actor: auth.displayName, role: 'Director', at, reason: 'Phase plan', changes }
    await client.query('insert into workflow_events(id,part_id,actor_id,actor_name,role,reason,changes,created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, null, auth.userId, auth.displayName, 'Director', event.reason, JSON.stringify({ machineCode: code, changes }), at])
    const updated: WorkflowState = {
      ...state, machines: state.machines.map((machine) => machine === before ? next : machine),
      ...(makeDefault ? { phasePlanDefault: plan } : {}), audit: [event, ...state.audit],
    }
    return { state: updated, result: { plan: planOf(updated, next)!, ...(updated.phasePlanDefault ? { defaultDays: updated.phasePlanDefault } : {}) } }
  })
}
