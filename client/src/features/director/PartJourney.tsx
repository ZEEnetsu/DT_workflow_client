import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router'
import { ArrowLeft, CalendarClock, Check, Clock3, Pencil, RefreshCw, Repeat2, Route as RouteIcon, TriangleAlert, Zap } from 'lucide-react'
import { daysBetween, istToday, validDay } from '../../domain/days'
import { assemblyLabel, orderLabel } from '../../domain/orders'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { ListHeader } from '../../shared/components/ListHeader'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { PageHeading, PartPreview, SearchBox } from '../../shared/components/ui'
import { useLiveQuery } from '../../shared/hooks/useLiveQuery'
import { tw } from '../../shared/styles/classes'
import { useAuth } from '../../state/auth'
import { JOURNEY_STEPS, PLAN_PHASES, projectJourney, type BatchPlan, type JourneyAssembly, type JourneyPart, type JourneyStep, type JourneyStepKey } from './api'
import { PHASE_LABEL, PhasePlanDialog } from './PhasePlanDialog'

const STEP_LABEL: Record<JourneyStepKey, string> = { imported: 'Imported', drawing: 'Drawing', rfq: 'RFQ sent', vendor: 'Vendor chosen', po: 'PO sent', received: 'Received', quality: 'Quality OK' }
/** Where a part waits, for the "Now at" filter. */
const NOW_AT: Record<JourneyStepKey, string> = { imported: 'Parts list', drawing: 'Drawing', rfq: 'RFQ', vendor: 'Vendor choice', po: 'Purchase order', received: 'Receiving', quality: 'Quality' }
const ROUTE_LABEL: Record<JourneyPart['route'], string> = { Vendor: 'RFQ', Direct: 'Direct order', 'In-house': 'In-house', Unassigned: 'Not planned' }
/** Basic columns before the steps, so a group heading spans them and the part steps. */
const LEAD_COLUMNS = 6

// Times are shown in India time, the day the server counts in, whatever the viewer's clock says.
const IST = 'Asia/Kolkata'
const stampDay = new Intl.DateTimeFormat('en-IN', { timeZone: IST, day: 'numeric', month: 'short' })
const stampClock = new Intl.DateTimeFormat('en-IN', { timeZone: IST, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const stampFull = new Intl.DateTimeFormat('en-IN', { timeZone: IST, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const plainDay = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short' })
const plainFull = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })

/** "5 Oct" and "14:05" in India time; a stamp of a day alone has no time. */
export function stampParts(at: string): { day: string; time?: string; full: string } {
  const day = validDay(at)
  if (day) { const date = new Date(`${day}T00:00:00Z`); return { day: plainDay.format(date), full: plainFull.format(date) } }
  const date = new Date(at)
  return { day: stampDay.format(date), time: stampClock.format(date), full: `${stampFull.format(date)} IST` }
}
/** The India day of an ISO time or a YYYY-MM-DD day. */
const dayOf = (at?: string) => !at ? undefined : validDay(at) ?? (Number.isNaN(Date.parse(at)) ? undefined : istToday(new Date(at)))
/** "same day", "+1 day", "+3 days" from one stamp to a later one; nothing when either is missing or the order is reversed. */
export function gapLabel(from?: string, to?: string) {
  const start = dayOf(from), end = dayOf(to)
  if (!start || !end) return undefined
  const days = daysBetween(start, end)
  return days < 0 ? undefined : days === 0 ? 'same day' : `+${days} ${days === 1 ? 'day' : 'days'}`
}
/** How long each done step took since the nearest earlier done step with a time; the first has none. */
export function stepGaps(steps: JourneyStep[]) {
  let previous: string | undefined
  return steps.map((step) => {
    if (step.state !== 'done' || !step.at) return undefined
    const gap = previous ? gapLabel(previous, step.at) : undefined
    previous = step.at
    return gap
  })
}
const latestOf = (values: (string | undefined)[]) => values.filter((value): value is string => !!value && !Number.isNaN(Date.parse(value)))
  .reduce<string | undefined>((max, value) => !max || Date.parse(value) > Date.parse(max) ? value : max, undefined)

const nowAt = (part: JourneyPart) => {
  const key = JOURNEY_STEPS.find((item) => ['now', 'late', 'issue'].includes(part.steps[item].state))
  return key ? NOW_AT[key] : part.steps.quality.state === 'done' ? 'All OK' : 'Not tracked'
}
/** The part's worst lateness against the plan, in whole days. */
const worstDelay = (part: JourneyPart) => Math.max(0, ...JOURNEY_STEPS.map((key) => part.steps[key].delay ?? 0))
const DELAY_ORDER = ['On plan', 'Late up to 2 days', 'Late over 2 days']
const FILTER_FIELDS: FilterField<JourneyPart>[] = [
  { key: 'now', label: 'Now at', values: nowAt, order: [...JOURNEY_STEPS.map((key) => NOW_AT[key]), 'All OK', 'Not tracked'] },
  { key: 'route', label: 'Route', values: (part) => ROUTE_LABEL[part.route], order: ['RFQ', 'Direct order', 'In-house', 'Not planned'] },
  {
    key: 'attention', label: 'Attention', order: ['Issue', 'Vendor late', 'Re-order', 'None'],
    values: (part) => {
      const states = JOURNEY_STEPS.map((key) => part.steps[key].state)
      const flags = [states.includes('issue') ? 'Issue' : '', states.includes('late') ? 'Vendor late' : '', part.reorder ? 'Re-order' : ''].filter(Boolean)
      return flags.length ? flags : ['None']
    },
  },
]
// Only a batch with a phase plan can be late against it.
const DELAY_FIELD: FilterField<JourneyPart> = { key: 'delay', label: 'Delay', order: DELAY_ORDER, values: (part) => { const worst = worstDelay(part); return DELAY_ORDER[worst === 0 ? 0 : worst <= 2 ? 1 : 2] } }

export type DelayTone = 'ok' | 'warn' | 'late'
/** Green when reached on or before the planned day, amber up to two days late, red after that; an open step not yet due has none. */
export function delayTone(step: JourneyStep): DelayTone | undefined {
  if (step.delay === undefined) return undefined
  if (step.delay === 0) return step.state === 'done' ? 'ok' : undefined
  return step.delay <= 2 ? 'warn' : 'late'
}
const dayCount = (count: number) => `${count} ${count === 1 ? 'day' : 'days'}`
/** "Planned by 28 Oct · 2 days late" for a step's tooltip. */
function planNote(step: JourneyStep) {
  if (!step.due) return undefined
  const by = `Planned by ${stampParts(step.due).day}`
  return step.delay ? `${by} · ${dayCount(step.delay)} late` : step.state === 'done' ? `${by} · on time` : by
}

/** One step on the part's rail: the time it was reached and how long it took, or where the part waits; against the plan, how late. */
export function StepChip({ step, label, gap, direct = false }: { step: JourneyStep; label: string; gap?: string; direct?: boolean }) {
  const tone = delayTone(step)
  const plan = planNote(step)
  if (step.state === 'todo' && !step.note && !step.delay) return <span className={tw('journey-dot')} role="img" data-export-value="" aria-label={[`${label}: not reached yet`, plan].filter(Boolean).join(' · ')} title={plan} />
  if (step.state === 'done') {
    const stamp = step.at ? stampParts(step.at) : undefined
    const title = [label, stamp?.full, step.note, plan].filter(Boolean).join(' · ')
    const detail = gap ?? (stamp ? undefined : step.note)
    return <span className={tw('journey-chip')} data-state="done" data-delay={tone} title={title}>
      <span className={tw('journey-when')}><Check size={12} strokeWidth={3} aria-hidden="true" />{stamp ? <><b>{stamp.day}</b>{stamp.time && <span>{stamp.time}</span>}</> : <b>Done</b>}</span>
      {(detail || !!step.delay) && <small>{detail}{!!step.delay && <em>{detail ? ' · ' : ''}{step.delay}d late</em>}</small>}
    </span>
  }
  const overdue = !!step.delay
  return <span className={tw('journey-chip')} data-state={step.state} data-delay={tone} title={[label, step.note, plan].filter(Boolean).join(' · ')}>
    <span className={tw('journey-when')}>
      {overdue ? <Clock3 size={12} aria-hidden="true" /> : <>
        {step.state === 'now' && <i className={tw('journey-pulse')} aria-hidden="true" />}
        {(step.state === 'late' || step.state === 'issue') && <TriangleAlert size={12} aria-hidden="true" />}
        {direct && step.state === 'skip' && <Zap size={12} aria-hidden="true" />}
      </>}
      <b>{overdue ? `Delayed by ${dayCount(step.delay!)}` : step.note}</b>
    </span>
    {overdue ? step.note && <small>{step.note}</small> : step.due && step.state !== 'skip' && <small>Plan by {stampParts(step.due).day}</small>}
  </span>
}

/** The batch's phase plan as a ruler of days, with the colour key; or the prompt to set one. */
function PlanStrip({ plan, paused = 0, canEdit, onEdit }: { plan?: BatchPlan; paused?: number; canEdit: boolean; onEdit: () => void }) {
  if (!plan) return <div className={tw('journey-plan journey-plan-empty')}>
    <CalendarClock size={20} aria-hidden="true" />
    <p><b>No phase plan yet.</b> Set the days for each phase to see which parts run late.</p>
    {canEdit && <button type="button" className={tw('button button-primary')} onClick={onEdit}><CalendarClock size={15} aria-hidden="true" />Set phase plan</button>}
  </div>
  let running = 0
  const total = PLAN_PHASES.reduce((sum, phase) => sum + plan.days[phase], 0)
  return <div className={tw('journey-plan')}>
    <div className={tw('journey-plan-title')}><small>{plan.source === 'batch' ? 'PHASE PLAN' : 'DEFAULT PLAN'}</small><strong>{dayCount(total)}</strong></div>
    <ol className={tw('journey-plan-bar')} aria-label="Days planned for each phase">
      {PLAN_PHASES.map((phase) => {
        running += plan.days[phase]
        return <li key={phase} style={{ flexGrow: Math.max(plan.days[phase], 1) }}><span>{PHASE_LABEL[phase]}</span><b>{plan.days[phase]}d</b><small>by day {running}</small></li>
      })}
    </ol>
    {canEdit && <button type="button" className={tw('button button-secondary')} onClick={onEdit}><Pencil size={14} aria-hidden="true" />Edit plan</button>}
    <div className={tw('journey-legend')} aria-label="Colour key">
      <span><i data-tone="ok" />On time</span><span><i data-tone="warn" />Up to 2 days late</span><span><i data-tone="late" />Over 2 days late</span>
      {paused > 0 && <span>Due days moved {dayCount(paused)} later for time on hold</span>}
    </div>
  </div>
}

function PartRow({ part }: { part: JourneyPart }) {
  const steps = JOURNEY_STEPS.map((key) => part.steps[key])
  const gaps = stepGaps(steps)
  return <tr className={tw('part-row')} data-part={part.partNo}>
    <td className={tw('mfg-pin-no sticky-body')}><span className={tw('part-code')}>{part.partNo}</span></td>
    <td className={tw('mfg-pin-preview sticky-body')}><PartPreview part={{ partNo: part.partNo, preview: part.preview }} downloadable={false} /></td>
    <td className={tw('mfg-pin-name sticky-body')}><span className={tw('journey-part')}><strong title={part.partName}>{part.partName}</strong>{(part.reorder || part.route === 'Direct') && <span className="flex flex-wrap gap-1">
      {part.reorder && <span className={tw('journey-tag')}><Repeat2 size={11} aria-hidden="true" />Re-order</span>}
      {part.route === 'Direct' && <span className={tw('journey-tag')} title="Ordered from one vendor without quotations"><Zap size={11} aria-hidden="true" />Direct order</span>}
    </span>}</span></td>
    <td>{part.material || <span className={tw('muted-cell')}>—</span>}</td>
    <td className={tw('number-col quantity-cell')}>{part.quantity}</td>
    <td className={tw('number-col quantity-cell')}>{part.batchQty}</td>
    {JOURNEY_STEPS.map((key, index) => <td key={key} className={tw('journey-td')} data-state={part.steps[key].state} data-delay={delayTone(part.steps[key])}><StepChip step={part.steps[key]} label={STEP_LABEL[key]} gap={gaps[index]} direct={key === 'rfq' && part.route === 'Direct'} /></td>)}
    {/* The build is the assembly's, shown once on its heading row. */}
    <td />
  </tr>
}

function AssemblyRow({ code, assembly, parts, qualityDone }: { code: string; assembly: JourneyAssembly; parts: number; qualityDone?: string }) {
  return <tr className={tw('assembly-group-row')} data-assembly={assembly.code}>
    <td colSpan={LEAD_COLUMNS + JOURNEY_STEPS.length}><span className={tw('group-row-label')}>
      <span className={tw('assembly-group-code')}>{assemblyLabel(code, assembly.code)}</span><strong>{assembly.name}</strong>
      <span>{parts} {parts === 1 ? 'part' : 'parts'}{assembly.units > 1 ? ` · ${assembly.units} machines` : ''}</span>
    </span></td>
    <td className={tw('journey-td journey-group-td')} data-state={assembly.build.state} data-delay={delayTone(assembly.build)}><StepChip step={assembly.build} label="Assembled" gap={gapLabel(qualityDone, assembly.build.at)} /></td>
  </tr>
}

/** "Received 28/40 · 3 late": done of the visible parts the step applies to, and how many run past the plan. */
function StepHead({ label, done, total, late = 0, worst = 0 }: { label: string; done: number; total: number; late?: number; worst?: number }) {
  return <th className={tw('journey-th')}><span>{label}</span>
    <span className={tw('journey-count')} data-export="skip" data-all={total > 0 && done === total} aria-label={`${done} of ${total} done`}>{done}/{total}</span>
    {late > 0 && <span data-export="skip" className={tw('journey-late-count')} data-tone={worst > 2 ? 'late' : 'warn'}>{late} late</span>}
  </th>
}

function JourneySheet({ code }: { code: string }) {
  const journey = useLiveQuery(() => projectJourney(code))
  const { has } = useAuth()
  const [search, setSearch] = useState('')
  const [planning, setPlanning] = useState(false)
  const data = journey.data
  const parts = useMemo(() => data?.parts ?? [], [data])
  const planned = !!data?.plan
  const term = search.trim().toLowerCase()
  const searched = useMemo(() => {
    if (!term) return parts
    const names = new Map((data?.assemblies ?? []).map((assembly) => [assembly.code, assembly.name]))
    return parts.filter((part) => `${part.partNo} ${part.partName} ${part.material} ${names.get(part.assemblyCode) ?? ''}`.toLowerCase().includes(term))
  }, [parts, data, term])
  const fields = useMemo(() => planned ? [...FILTER_FIELDS, DELAY_FIELD] : FILTER_FIELDS, [planned])
  const filters = useListFilters(fields, searched)
  const visible = filters.apply(searched)
  const groups = (data?.assemblies ?? []).map((assembly) => ({ assembly, parts: visible.filter((part) => part.assemblyCode === assembly.code) })).filter((group) => group.parts.length)
  const narrowed = visible.length !== parts.length
  const lateness = (steps: JourneyStep[]) => { const delays = steps.map((step) => step.delay ?? 0).filter((delay) => delay > 0); return { late: delays.length, worst: Math.max(0, ...delays) } }
  const count = (key: JourneyStepKey) => {
    const applies = visible.filter((part) => part.steps[key].state !== 'skip')
    return { done: applies.filter((part) => part.steps[key].state === 'done').length, total: applies.length, ...lateness(applies.map((part) => part.steps[key])) }
  }
  const built = groups.filter((group) => group.assembly.build.state === 'done').length
  const builds = lateness(groups.map((group) => group.assembly.build))

  let body
  if (!data) body = journey.error
    ? <div className="grid justify-items-start gap-3 p-5"><p role="alert" className={tw('q-error')}>{journey.error}</p><button type="button" className={tw('button button-secondary')} onClick={() => void journey.refresh()}><RefreshCw size={15} aria-hidden="true" />Try again</button></div>
    : <div className="grid gap-3 p-5" role="status" aria-label="Loading the part journey">{Array.from({ length: 4 }, (_, index) => <span key={index} className="block h-12 animate-pulse rounded-xl bg-surface-soft motion-reduce:animate-none" />)}</div>
  else if (!parts.length) body = <p className={tw('empty-table')}>No MFG parts on this order yet.</p>
  else if (!visible.length) body = <div className={tw('empty-table')}>No matching parts. <button type="button" className={tw('text-link')} onClick={() => { setSearch(''); filters.clear() }}>Clear filters</button></div>
  else body = <ScrollableTable>
    <table className={tw('data-table journey-table')}>
      <thead><tr>
        <th className={tw('mfg-pin-no sticky-head')}>Part no.</th><th className={tw('mfg-pin-preview sticky-head')}>Preview</th><th className={tw('mfg-pin-name sticky-head')}>Part name</th><th>Material</th>
        <th className={tw('number-col')}>Qty</th><th className={tw('number-col')}>Batch qty</th>
        {JOURNEY_STEPS.map((key) => <StepHead key={key} label={STEP_LABEL[key]} {...count(key)} />)}
        <StepHead label="Assembled" done={built} total={groups.length} {...builds} />
      </tr></thead>
      <tbody>{groups.flatMap(({ assembly, parts: rows }) => [
        <AssemblyRow key={`a:${assembly.code}`} code={code} assembly={assembly} parts={rows.length}
          qualityDone={latestOf(parts.filter((part) => part.assemblyCode === assembly.code && part.steps.quality.state === 'done').map((part) => part.steps.quality.at))} />,
        ...rows.map((part) => <PartRow key={part.id} part={part} />),
      ])}</tbody>
    </table>
  </ScrollableTable>

  return <>
    <PageHeading eyebrow={`DIRECTOR / ${orderLabel(code)}`} title={data?.name ?? 'Part journey'}
      aside={<Link className={tw('button button-secondary')} to={`/director/projects/${encodeURIComponent(code)}`}><ArrowLeft size={15} aria-hidden="true" />Project</Link>} />
    <section className={tw('surface')} aria-label="Part journey">
      <ListHeader title={<><RouteIcon size={17} aria-hidden="true" className="mr-2 inline align-[-3px] text-accent-ink" />Part journey</>} count={parts.length} download={{ name: `Part journey ${orderLabel(code).replace(' · ', ' ')}` }}
        search={<SearchBox value={search} onChange={setSearch} placeholder="Search part no. or name" />} filters={filters}
        meta={data && narrowed ? <span><b>{visible.length}</b> of {parts.length} parts</span> : undefined} />
      {data && <PlanStrip plan={data.plan} paused={data.pausedDays} canEdit={has('projects:write')} onEdit={() => setPlanning(true)} />}
      {body}
    </section>
    {planning && data && <PhasePlanDialog journey={data} onClose={() => setPlanning(false)} onSaved={() => { setPlanning(false); void journey.refresh() }} />}
  </>
}

/** The Director's sheet of one order: every MFG part through its steps, each stamped with when it was reached. */
export function PartJourneyPage() {
  const { code = '' } = useParams()
  return <JourneySheet key={code} code={code} />
}
