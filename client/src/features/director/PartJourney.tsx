import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router'
import { ArrowLeft, Check, RefreshCw, Repeat2, Route as RouteIcon, TriangleAlert, Zap } from 'lucide-react'
import { daysBetween, istToday, validDay } from '../../domain/days'
import { assemblyLabel, orderLabel } from '../../domain/orders'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { ListHeader } from '../../shared/components/ListHeader'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { PageHeading, PartPreview, SearchBox } from '../../shared/components/ui'
import { useLiveQuery } from '../../shared/hooks/useLiveQuery'
import { tw } from '../../shared/styles/classes'
import { JOURNEY_STEPS, projectJourney, type JourneyAssembly, type JourneyPart, type JourneyStep, type JourneyStepKey } from './api'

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
  const key = JOURNEY_STEPS.find((item) => part.steps[item].state === 'now' || part.steps[item].state === 'late')
  return key ? NOW_AT[key] : part.steps.quality.state === 'done' ? 'All OK' : 'Not tracked'
}
const FILTER_FIELDS: FilterField<JourneyPart>[] = [
  { key: 'now', label: 'Now at', values: nowAt, order: [...JOURNEY_STEPS.map((key) => NOW_AT[key]), 'All OK', 'Not tracked'] },
  { key: 'route', label: 'Route', values: (part) => ROUTE_LABEL[part.route], order: ['RFQ', 'Direct order', 'In-house', 'Not planned'] },
  {
    key: 'attention', label: 'Attention', order: ['Late', 'Re-order', 'None'],
    values: (part) => { const flags = [JOURNEY_STEPS.some((key) => part.steps[key].state === 'late') ? 'Late' : '', part.reorder ? 'Re-order' : ''].filter(Boolean); return flags.length ? flags : ['None'] },
  },
]

/** One step on the part's rail: the time it was reached and how long it took, or where the part waits. */
export function StepChip({ step, label, gap, direct = false }: { step: JourneyStep; label: string; gap?: string; direct?: boolean }) {
  if (step.state === 'todo' && !step.note) return <span className={tw('journey-dot')} role="img" aria-label={`${label}: not reached yet`} />
  if (step.state === 'done') {
    const stamp = step.at ? stampParts(step.at) : undefined
    const title = [label, stamp?.full, step.note].filter(Boolean).join(' · ')
    const detail = gap ?? (stamp ? undefined : step.note)
    return <span className={tw('journey-chip')} data-state="done" title={title}>
      <span className={tw('journey-when')}><Check size={12} strokeWidth={3} aria-hidden="true" />{stamp ? <><b>{stamp.day}</b>{stamp.time && <span>{stamp.time}</span>}</> : <b>Done</b>}</span>
      {detail && <small>{detail}</small>}
    </span>
  }
  return <span className={tw('journey-chip')} data-state={step.state} title={`${label} · ${step.note ?? ''}`}>
    <span className={tw('journey-when')}>
      {step.state === 'now' && <i className={tw('journey-pulse')} aria-hidden="true" />}
      {step.state === 'late' && <TriangleAlert size={12} aria-hidden="true" />}
      {direct && step.state === 'skip' && <Zap size={12} aria-hidden="true" />}
      <b>{step.note}</b>
    </span>
  </span>
}

function PartRow({ part }: { part: JourneyPart }) {
  const steps = JOURNEY_STEPS.map((key) => part.steps[key])
  const gaps = stepGaps(steps)
  return <tr className={tw('part-row')} data-part={part.partNo}>
    <td className={tw('sticky-col sticky-body')}><span className={tw('part-code')}>{part.partNo}</span></td>
    <td><PartPreview part={{ partNo: part.partNo, preview: part.preview }} downloadable={false} /></td>
    <td><span className={tw('journey-part')}><strong title={part.partName}>{part.partName}</strong>{(part.reorder || part.route === 'Direct') && <span className="flex flex-wrap gap-1">
      {part.reorder && <span className={tw('journey-tag')}><Repeat2 size={11} aria-hidden="true" />Re-order</span>}
      {part.route === 'Direct' && <span className={tw('journey-tag')} title="Ordered from one vendor without quotations"><Zap size={11} aria-hidden="true" />Direct order</span>}
    </span>}</span></td>
    <td>{part.material || <span className={tw('muted-cell')}>—</span>}</td>
    <td className={tw('number-col quantity-cell')}>{part.quantity}</td>
    <td className={tw('number-col quantity-cell')}>{part.batchQty}</td>
    {JOURNEY_STEPS.map((key, index) => <td key={key} className={tw('journey-td')} data-state={part.steps[key].state}><StepChip step={part.steps[key]} label={STEP_LABEL[key]} gap={gaps[index]} direct={key === 'rfq' && part.route === 'Direct'} /></td>)}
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
    <td className={tw('journey-td journey-group-td')} data-state={assembly.build.state}><StepChip step={assembly.build} label="Assembled" gap={gapLabel(qualityDone, assembly.build.at)} /></td>
  </tr>
}

/** "Received 28/40": done of the visible parts the step applies to. */
function StepHead({ label, done, total }: { label: string; done: number; total: number }) {
  return <th className={tw('journey-th')}><span>{label}</span><span className={tw('journey-count')} data-all={total > 0 && done === total} aria-label={`${done} of ${total} done`}>{done}/{total}</span></th>
}

function JourneySheet({ code }: { code: string }) {
  const journey = useLiveQuery(() => projectJourney(code))
  const [search, setSearch] = useState('')
  const data = journey.data
  const parts = useMemo(() => data?.parts ?? [], [data])
  const term = search.trim().toLowerCase()
  const searched = useMemo(() => {
    if (!term) return parts
    const names = new Map((data?.assemblies ?? []).map((assembly) => [assembly.code, assembly.name]))
    return parts.filter((part) => `${part.partNo} ${part.partName} ${part.material} ${names.get(part.assemblyCode) ?? ''}`.toLowerCase().includes(term))
  }, [parts, data, term])
  const filters = useListFilters(FILTER_FIELDS, searched)
  const visible = filters.apply(searched)
  const groups = (data?.assemblies ?? []).map((assembly) => ({ assembly, parts: visible.filter((part) => part.assemblyCode === assembly.code) })).filter((group) => group.parts.length)
  const narrowed = visible.length !== parts.length
  const count = (key: JourneyStepKey) => {
    const applies = visible.filter((part) => part.steps[key].state !== 'skip')
    return { done: applies.filter((part) => part.steps[key].state === 'done').length, total: applies.length }
  }
  const built = groups.filter((group) => group.assembly.build.state === 'done').length

  let body
  if (!data) body = journey.error
    ? <div className="grid justify-items-start gap-3 p-5"><p role="alert" className={tw('q-error')}>{journey.error}</p><button type="button" className={tw('button button-secondary')} onClick={() => void journey.refresh()}><RefreshCw size={15} aria-hidden="true" />Try again</button></div>
    : <div className="grid gap-3 p-5" role="status" aria-label="Loading the part journey">{Array.from({ length: 4 }, (_, index) => <span key={index} className="block h-12 animate-pulse rounded-xl bg-surface-soft motion-reduce:animate-none" />)}</div>
  else if (!parts.length) body = <p className={tw('empty-table')}>No MFG parts on this order yet.</p>
  else if (!visible.length) body = <div className={tw('empty-table')}>No matching parts. <button type="button" className={tw('text-link')} onClick={() => { setSearch(''); filters.clear() }}>Clear filters</button></div>
  else body = <ScrollableTable>
    <table className={tw('data-table journey-table')}>
      <thead><tr>
        <th className={tw('sticky-col sticky-head')}>Part no.</th><th>Preview</th><th>Part name</th><th>Material</th>
        <th className={tw('number-col')}>Qty</th><th className={tw('number-col')}>Batch qty</th>
        {JOURNEY_STEPS.map((key) => <StepHead key={key} label={STEP_LABEL[key]} {...count(key)} />)}
        <StepHead label="Assembled" done={built} total={groups.length} />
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
      <ListHeader title={<><RouteIcon size={17} aria-hidden="true" className="mr-2 inline align-[-3px] text-accent" />Part journey</>} count={parts.length}
        search={<SearchBox value={search} onChange={setSearch} placeholder="Search part no. or name" />} filters={filters}
        meta={data && narrowed ? <span><b>{visible.length}</b> of {parts.length} parts</span> : undefined} />
      {body}
    </section>
  </>
}

/** The Director's sheet of one order: every MFG part through its steps, each stamped with when it was reached. */
export function PartJourneyPage() {
  const { code = '' } = useParams()
  return <JourneySheet key={code} code={code} />
}
