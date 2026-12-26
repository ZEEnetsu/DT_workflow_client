import { addDays, dayLabel, dayOf, daysBetween, istDay } from '../../notifications/domain/time.js'
import { planOf, planTotal, type PhasePlan, type PlanPhase } from './phase-plan.js'
import { assemblyCodeOf, assemblyCodesOf, assemblySummary, buildsOf, deliveryStage, effectiveDue, flowQty, hasLiveLots, liveLots, orderRefOf, portionsOf, receivedPieces, requiredPieces, sentFlowsOf, serialsOf, vendorFlowOf } from './quality.js'
import { attachmentRef, viewLedger, type AttachmentRef } from './quality-views.js'
import type { MachineRecord, PartRecord, VendorFlow, WorkflowState } from './state.js'
import { pausedDays } from './order-status.js'

/**
 * The Director's part journey for one order: each MFG part's steps from import to Quality OK, and each
 * assembly's build, with the time each was reached. Like quality-views.ts it is an explicit whitelist: no
 * prices, quotes, emails, reasons, machinists or client details. Every time shown is one the server stamped.
 * With a phase plan (phase-plan.ts) each step also carries the day it is due and how many days it ran past it.
 */

export const JOURNEY_STEPS = ['imported', 'drawing', 'rfq', 'vendor', 'po', 'received', 'quality'] as const
export type JourneyStepKey = (typeof JOURNEY_STEPS)[number]
/**
 * done: reached, `at` says when; now / late: where the part is (late: the vendor is past due, shown only without a
 * plan); issue: a problem holds it (rework, reject, an assembly issue); skip: not on its route; todo: not reached yet.
 */
export type JourneyState = 'done' | 'now' | 'late' | 'issue' | 'skip' | 'todo'
/**
 * `at` is an ISO time, or a YYYY-MM-DD day where only the day was recorded. With a plan, `due` is the India day
 * the step is planned by and `delay` the whole days it was reached after it (done) or is past it today (open).
 */
export interface JourneyStep { state: JourneyState; at?: string; note?: string; due?: string; delay?: number }
export type JourneyRoute = 'Unassigned' | 'Vendor' | 'Direct' | 'In-house'
export interface JourneyPart {
  id: string; partNo: string; partName: string; assemblyCode: string; material: string
  /** `quantity` is per machine; `batchQty` covers every machine of the order. */
  quantity: number; batchQty: number
  preview?: AttachmentRef; route: JourneyRoute
  /** The current order replaces rejected pieces. */
  reorder: boolean
  steps: Record<JourneyStepKey, JourneyStep>
}
/** An assembly's build across the order's machines: `completed` of `units` built. */
export interface JourneyAssembly { code: string; name: string; parts: number; units: number; completed: number; build: JourneyStep }
export interface PartJourney {
  code: string; name: string; units: number
  /** The plan the batch is measured against (its own, or the default) and the default for new batches. */
  plan?: { days: PhasePlan; source: 'batch' | 'default' }; defaultDays?: PhasePlan
  /** Days the order spent on hold or deleted; its due days moved later by them. */
  pausedDays?: number
  assemblies: JourneyAssembly[]; parts: JourneyPart[]
}

const IMPORT_FIELDS = new Set(['Imported row', 'Part added'])

const done = (at?: string, note?: string): JourneyStep => ({ state: 'done', ...(at ? { at } : {}), ...(note ? { note } : {}) })
const step = (state: JourneyState, note?: string): JourneyStep => ({ state, ...(note ? { note } : {}) })
const time = (value?: string) => value ? Date.parse(value) : Number.NaN
/** The later of two times; an unreadable one loses. */
function later(a?: string, b?: string) {
  if (Number.isNaN(time(a))) return Number.isNaN(time(b)) ? undefined : b
  return time(b) > time(a) ? b : a
}
const latest = (values: (string | undefined)[]) => values.reduce<string | undefined>((max, value) => later(max, value), undefined)
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

/** When each model part first joined the list: the Designer's import row, or the part added by hand. */
function importTimes(state: WorkflowState) {
  const times = new Map<string, string>()
  for (const event of state.audit) {
    const changes = event.changes
    if (!Array.isArray(changes) || !changes.some((change) => IMPORT_FIELDS.has(String((change as { field?: unknown } | null)?.field)))) continue
    const id = typeof event.partId === 'string' ? event.partId : ''
    const at = typeof event.at === 'string' && !Number.isNaN(Date.parse(event.at)) ? event.at : ''
    if (!id || !at) continue
    const seen = times.get(id)
    if (!seen || time(at) < time(seen)) times.set(id, at)
  }
  return times
}

const vendorName = (state: WorkflowState, code: string) => {
  const name = state.vendors.find((vendor) => vendor.code === code)?.name
  return typeof name === 'string' && name ? name : code
}

/** The day the current order's pieces came in: its delivery lot's time, else the receiving day. */
function receivedAt(part: PartRecord, flow: VendorFlow) {
  const ref = orderRefOf(flow)
  const lots = liveLots(part).filter((lot) => (lot.source === 'Delivery' || lot.source === 'Replacement') && (!ref || lot.orderRef === ref))
  return latest(lots.map((lot) => lot.deliveredAt)) ?? flow.receivedDate
}

function qualityStep(part: PartRecord): JourneyStep {
  const ledger = viewLedger(part)
  if (ledger.ok >= ledger.required) return done(latest(liveLots(part).filter((lot) => (lot.verdict?.counts.ok ?? 0) > 0).map((lot) => lot.verdict!.at)), `${ledger.required} pcs OK`)
  // In-house parts do not reach Quality yet.
  if (part.ppc.route === 'In-house' && !hasLiveLots(part)) return step('skip', 'Not tracked')
  const rework = ledger.reworkToConfirm + ledger.atVendor
  const reject = ledger.rejectToConfirm + ledger.reordered
  if (rework || reject) return step('issue', [rework ? `Rework ${rework}` : '', reject ? `Reject ${reject}` : ''].filter(Boolean).join(' · '))
  if (ledger.awaiting > 0) return step('now', `${ledger.awaiting} to inspect`)
  if (ledger.ok > 0) return step('now', `${ledger.ok} of ${ledger.required} OK`)
  return step('todo', 'Awaiting receipt')
}

/** Steps in order, before the first open step is marked as the one the part waits at. */
function rawSteps(state: WorkflowState, part: PartRecord, order: MachineRecord, imported: string | undefined, today: string, planned: boolean): JourneyStep[] {
  const since = order.createdAt
  const firstDrawing = part.designId ? state.designParts?.find((design) => design.id === part.designId)?.revisions?.[0]?.drawing.attachedAt : undefined
  const inHouse = part.ppc.route === 'In-house'
  const flow = vendorFlowOf(part)
  const portions = portionsOf(part)
  const sent = sentFlowsOf(part)
  const vendorStep = (make: (flow: VendorFlow) => JourneyStep) => inHouse ? step('skip', 'In-house') : flow ? make(flow) : step('todo', 'Route to plan')
  const sentTo = (flow: VendorFlow) => Object.keys(flow.rfqSentTo ?? {}).length
  return [
    // A later order of the model gets its copy of the list when it is created.
    imported ? done(later(imported, since)) : done(undefined, 'Time not recorded'),
    // A revision keeps the day the first drawing came, so it never makes the step look late.
    part.drawing ? done(later(firstDrawing ?? part.drawing.attachedAt, since), part.drawing.rev ? `Rev ${part.drawing.rev}` : undefined) : step('todo', 'Awaiting drawing'),
    vendorStep((flow) => flow.rfqSentAt ? done(flow.rfqSentAt, sentTo(flow) ? `To ${plural(sentTo(flow), 'vendor')}` : undefined)
      : flow.sourcing === 'Direct' ? step('skip', 'Direct order')
        : step('todo', flow.selectedVendorCodes.length ? 'RFQ to send' : 'Vendors to pick')),
    vendorStep((flow) => flow.winningVendorCode ? done(flow.winnerChosenAt, vendorName(state, flow.winningVendorCode))
      : flow.rfqSentAt ? step('todo', `${flow.quotes.filter((quote) => String(quote.price ?? '').trim()).length} of ${sentTo(flow)} quoted`)
        : step('todo', 'Vendor to choose')),
    // Partial ordering: a step is done once the whole quantity reached it; until then it says how far it got.
    vendorStep((flow) => {
      if (!portions.length) return flow.orderSentAt ? done(flow.orderSentAt, flow.poNumber) : step('todo', flow.winningVendorCode ? 'PO to send' : 'Not ordered')
      const ordered = sent.reduce((total, item) => total + flowQty(part, item), 0)
      return flow.orderSentAt ? done(flow.orderSentAt, `${sent.length} POs`) : step('todo', `${ordered} of ${ordered + flowQty(part, flow)} ordered`)
    }),
    vendorStep((flow) => {
      if (portions.length) {
        const open = sent.filter((item) => item.deliveryStatus !== 'Received')
        if (flow.orderSentAt && !open.length) return done(latest(sent.map((item) => receivedAt(part, item))))
        if (!open.length) return step('todo', `${sent.reduce((total, item) => total + receivedPieces(part, item), 0)} pcs received · rest not ordered`)
        const due = open.map((item) => effectiveDue(item)).filter((day): day is string => !!day).sort()[0]
        const got = `${sent.reduce((total, item) => total + receivedPieces(part, item), 0)} of ${sent.reduce((total, item) => total + flowQty(part, item), 0)} received`
        if (due && open.some((item) => deliveryStage(item, today) === 'Delayed')) return planned ? step('now', `${got} · vendor late`) : step('late', `${got} · delayed`)
        return step('now', due ? `${got} · due ${dayLabel(due)}` : got)
      }
      if (flow.deliveryStatus === 'Received') return done(receivedAt(part, flow))
      if (flow.deliveryStatus !== 'Ordered') return step('todo', 'Not ordered')
      const due = effectiveDue(flow)
      // With a plan, the plan alone decides what is late; the vendor's lateness is a note.
      if (due && deliveryStage(flow, today) === 'Delayed') return planned ? step('now', `Vendor late ${daysBetween(due, today)}d`) : step('late', `Delayed ${daysBetween(due, today)}d`)
      return step('now', due ? `${planned ? 'Vendor due' : 'Due'} ${dayLabel(due)}` : 'Ordered')
    }),
    qualityStep(part),
  ]
}

/** The first open step is where the part waits; later steps that have not started show nothing. */
function settle(steps: JourneyStep[]): JourneyStep[] {
  const frontier = steps.findIndex((item) => item.state !== 'done' && item.state !== 'skip')
  return steps.map((item, index) => item.state !== 'todo' ? item : index === frontier ? { ...item, state: 'now' } : { state: 'todo' })
}

/** The plan's phase for each journey step; the import starts the clock. */
const STEP_PHASE: Record<JourneyStepKey, PlanPhase | undefined> = { imported: undefined, drawing: 'drawing', rfq: 'rfq', vendor: 'vendor', po: 'po', received: 'received', quality: 'quality' }

/**
 * The step measured against the day it is due: done steps by the day they were reached, open ones by today.
 * `paused` gives the days the order was on hold or deleted up to a day; they move the due day later.
 */
export function timed(item: JourneyStep, due: string, today: string, paused: (to: string) => number = () => 0): JourneyStep {
  if (item.state === 'skip') return item
  const reached = item.state === 'done' ? dayOf(item.at) : today
  if (!reached) return { ...item, due }
  const shifted = addDays(due, paused(reached))
  return { ...item, due: shifted, delay: Math.max(0, daysBetween(shifted, reached)) }
}

/**
 * Each step is due its phase's running total of days after the start, so a skipped phase still uses its days
 * and an early delay carries into later phases.
 */
export function applyPlan(steps: JourneyStep[], start: string, plan: PhasePlan, today: string, paused?: (to: string) => number): JourneyStep[] {
  let running = 0
  return steps.map((item, index) => {
    const phase = STEP_PHASE[JOURNEY_STEPS[index]]
    if (!phase) return item
    running += plan[phase]
    return timed(item, addDays(start, running), today, paused)
  })
}

/** The India day a part's clock starts: when it joined this order's parts list. */
const startOf = (steps: JourneyStep[], order: MachineRecord) => dayOf(steps[0]?.at) ?? dayOf(order.createdAt)

function partView(state: WorkflowState, part: PartRecord, order: MachineRecord, imported: string | undefined, today: string, plan?: PhasePlan): JourneyPart {
  const flow = vendorFlowOf(part)
  const settled = settle(rawSteps(state, part, order, imported, today, !!plan))
  const start = plan ? startOf(settled, order) : undefined
  const steps = plan && start ? applyPlan(settled, start, plan, today, (to) => pausedDays(order, start, to)) : settled
  return {
    id: part.id, partNo: part.partNo, partName: part.partName, assemblyCode: assemblyCodeOf(part.partNo), material: part.material,
    quantity: part.quantity, batchQty: requiredPieces(part),
    // Outside the Designer a preview is served through a part with a drawing, as on the Assembly board.
    ...(part.preview && part.drawing ? { preview: attachmentRef(part.preview) } : {}),
    route: part.ppc.route === 'In-house' ? 'In-house' : flow ? (flow.sourcing === 'Direct' ? 'Direct' : 'Vendor') : 'Unassigned',
    reorder: !!flow?.reorder,
    steps: Object.fromEntries(JOURNEY_STEPS.map((key, index) => [key, steps[index]])) as Record<JourneyStepKey, JourneyStep>,
  }
}

function assemblyView(state: WorkflowState, code: string, assemblyCode: string): JourneyAssembly {
  const summary = assemblySummary(state, code, assemblyCode)
  const serials = new Set(serialsOf(state, code))
  const { units, completed, started } = summary
  const built = `${completed}/${units} built`
  const build = units && completed === units
    ? done(latest(buildsOf(state, code, assemblyCode).filter((item) => serials.has(item.serial)).map((item) => item.completedAt)), `Built ${units}/${units}`)
    : summary.issue ? step('issue', started ? `Issue raised · ${built}` : 'Issue raised')
      : started ? step('now', `In build · ${built}`)
        : summary.status === 'Ready to build' ? step('now', 'Ready to build')
          : step('todo', 'Collecting parts')
  return { code: assemblyCode, name: summary.assemblyName, parts: summary.parts, units, completed, build }
}

/** The order's journey, or undefined when there is no such order. `today` is the India day Delayed counts from. */
export function partJourney(state: WorkflowState, code: string, today = istDay(new Date())): PartJourney | undefined {
  const order = state.machines.find((item) => item.code === code)
  if (!order) return undefined
  const imports = importTimes(state)
  const plan = planOf(state, order)
  const opened = dayOf(order.publishedAt ?? order.createdAt)
  const paused = opened ? pausedDays(order, opened, today) : 0
  const parts = state.parts.filter((part) => part.machineCode === code && part.kind === 'MFG').sort((a, b) => a.partNo.localeCompare(b.partNo))
  const views = parts.map((part) => partView(state, part, order, imports.get(part.designId ?? '') ?? imports.get(part.id), today, plan?.days))
  // An assembly is due the whole plan after the last of its parts joined the list.
  const starts = new Map<string, string>()
  for (const part of views) {
    const start = plan ? startOf(JOURNEY_STEPS.map((key) => part.steps[key]), order) : undefined
    if (start && start > (starts.get(part.assemblyCode) ?? '')) starts.set(part.assemblyCode, start)
  }
  const assemblies = assemblyCodesOf(state, code).map((assemblyCode) => {
    const assembly = assemblyView(state, code, assemblyCode)
    const start = starts.get(assemblyCode)
    return plan && start ? { ...assembly, build: timed(assembly.build, addDays(start, planTotal(plan.days)), today, (to) => pausedDays(order, start, to)) } : assembly
  })
  return {
    code, name: order.name, units: serialsOf(state, code).length,
    ...(plan ? { plan } : {}), ...(state.phasePlanDefault ? { defaultDays: state.phasePlanDefault } : {}),
    // Days on hold or deleted so far: due days moved later by these.
    ...(paused ? { pausedDays: paused } : {}),
    assemblies, parts: views,
  }
}
