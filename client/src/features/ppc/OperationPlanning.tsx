import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { ArrowUpRight, ChartNoAxesCombined, CircleCheck, Clock3, History, Layers3 } from 'lucide-react'
import { demoUsers } from '../../data/demo'
import { groupPartsByAssembly } from '../../domain/grouping'
import { orderLock, partPriority } from '../../domain/model'
import { assemblyLabel, orderLabel } from '../../domain/orders'
import { durationHours, formatDuration, hoursIssue, MAX_OPERATIONS, OPERATION_TYPES, operationField, operationTotals, setOperationHours, setOperationType } from '../../domain/operations'
import type { Part } from '../../domain/types'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { ListHeader } from '../../shared/components/ListHeader'
import { Pagination, usePagination } from '../../shared/components/Pagination'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { PageHeading, PriorityBadge, SearchBox, StatCard, StatusBadge } from '../../shared/components/ui'
import { SelectionHint, SheetCell, SheetHeader } from '../../shared/sheet/SheetParts'
import { SheetHistoryPanel } from '../../shared/sheet/SheetHistory'
import { SheetSaveActions } from '../../shared/sheet/SheetSave'
import { useSheet, type SheetColumn } from '../../shared/sheet/useSheet'
import { tw } from '../../shared/styles/classes'
import { useDemo } from '../../state/store'
import { lockedColumns } from './columns'
import { PartOpenButton } from './PartOpenButton'

type PlanTab = 'all' | 'Unplanned' | 'Needs estimate' | 'Estimated'
const tabs: PlanTab[] = ['all', 'Unplanned', 'Needs estimate', 'Estimated']
const filters: FilterField<Part>[] = [
  { key: 'assembly', label: 'Assembly', values: (part) => part.assemblyName },
  { key: 'priority', label: 'Priority', values: (part) => partPriority(part), order: ['Urgent', 'High', 'Normal'] },
  { key: 'operation', label: 'Operation', values: (part) => (part.ppc.operations ?? []).map((step) => step.type), order: OPERATION_TYPES },
]
const isOperationField = (field: string) => /^Operation [1-5] (machine|operation|hr\/part)$/.test(field)

/** Ten editable columns: the machine and the per-part estimate for each ordered operation. */
export function operationColumns(): SheetColumn[] {
  return Array.from({ length: MAX_OPERATIONS }, (_, index): SheetColumn[] => [
    {
      key: `operations.${index}.type`, field: operationField(index, 'type'), label: `Operation ${index + 1} operation`, kind: 'select',
      lockReason: (part) => index && !part.ppc.operations?.[index - 1]?.type ? 'Choose the preceding operation first.' : null,
      options: () => ['', ...OPERATION_TYPES], optionLabel: (value) => value || 'Remove operation',
      get: (part) => part.ppc.operations?.[index]?.type ?? '',
      set: (part, value) => setOperationType(part, index, String(value)),
      display: (part) => part.ppc.operations?.[index]?.type
        ? <span className="inline-flex max-w-full items-center gap-2 rounded-lg bg-accent-soft px-2.5 py-1.5 font-bold text-accent"><span className="size-1.5 shrink-0 rounded-full bg-accent" />{part.ppc.operations[index].type}</span>
        : <span className={tw('muted-cell')}>Choose operation</span>,
      className: 'operation-machine',
    },
    {
      key: `operations.${index}.hours`, field: operationField(index, 'hours'), label: `Operation ${index + 1} hr/part`, kind: 'text', editorPlaceholder: '1:30', editorInputMode: 'text',
      lockReason: (part) => part.ppc.operations?.[index]?.type ? null : 'Choose this operation first.',
      get: (part) => part.ppc.operations?.[index]?.hoursPerPiece ?? '',
      set: (part, value) => setOperationHours(part, index, String(value)),
      display: (part) => {
        const hours = part.ppc.operations?.[index]?.hoursPerPiece
        return hours ? <span className="flex flex-col items-end gap-0.5 tabular-nums"><strong className="text-ink">{hoursIssue(hours) ? hours : formatDuration(durationHours(hours)!)}</strong><small className="text-[10px] text-muted">{hoursIssue(hours) ? 'Check time' : `Batch ${formatDuration(durationHours(hours)! * operationTotals(part).pieces)}`}</small></span>
          : <span className={tw('muted-cell')}>Add time</span>
      },
      className: 'operation-hours',
    },
  ]).flat()
}

export function OperationPlanningPage() {
  const { state, drafts } = useDemo()
  const [params] = useSearchParams()
  const focusId = params.get('part')
  const focusedPage = useRef<string | null>(null)
  const machineCode = state.selectedMachineCode
  const [tab, setTab] = useState<PlanTab>('all')
  const [search, setSearch] = useState('')
  const [history, setHistory] = useState(false)
  const [jump, setJump] = useState<{ id: string; field: string } | null>(null)
  const lock = orderLock(state.machines, machineCode)
  const columns = useMemo(() => lockedColumns(operationColumns(), lock?.reason ?? null), [lock?.reason])
  const all = state.parts.filter((part) => part.machineCode === machineCode && part.kind === 'MFG' && part.drawing && part.ppc.route === 'In-house')
  // The summary and row totals respond to unsaved cells, including edits on a different page of this sheet.
  const draft = drafts.Operations.patches
  const candidate = (part: Part) => columns.reduce((next, column) => draft[part.id] && column.key in draft[part.id] ? column.set(next, draft[part.id][column.key]) : next, part)
  const effective = all.map(candidate)
  const totals = { unplanned: 0, needs: 0, estimated: 0, known: 0 }
  for (const part of effective) {
    const result = operationTotals(part)
    totals.known += result.knownHours
    if (result.status === 'Unplanned') totals.unplanned++
    else if (result.status === 'Needs estimate') totals.needs++
    else totals.estimated++
  }
  const query = search.trim().toLowerCase()
  const searched = effective.filter((part) => !query || `${part.partNo} ${part.partName} ${part.assemblyName} ${part.material} ${(part.ppc.operations ?? []).map((step) => step.type).join(' ')}`.toLowerCase().includes(query))
  const selectedFilters = useListFilters(filters, searched)
  const base = selectedFilters.apply(searched)
  const counts = Object.fromEntries(tabs.map((key) => [key, key === 'all' ? base.length : base.filter((part) => operationTotals(part).status === key).length])) as Record<PlanTab, number>
  const visible = base.filter((part) => tab === 'all' || operationTotals(part).status === tab)
  const paging = usePagination(visible, `${machineCode}|${tab}|${search}|${JSON.stringify(selectedFilters.selected)}`)
  useEffect(() => {
    if (!focusId || focusedPage.current === `${machineCode}:${focusId}`) return
    const index = visible.findIndex((part) => part.id === focusId)
    if (index < 0) return
    focusedPage.current = `${machineCode}:${focusId}`
    paging.setPage(Math.floor(index / paging.size) + 1)
  }, [focusId, machineCode, visible, paging.size])
  const groups = groupPartsByAssembly(paging.rows)
  const sheet = useSheet({ sheet: 'Operations', user: demoUsers.ppc, rows: groups.flatMap((group) => group.parts).map((part) => state.parts.find((saved) => saved.id === part.id)!), columns })
  useEffect(() => {
    if (!jump) return
    const index = visible.findIndex((part) => part.id === jump.id)
    if (index < 0) return
    const page = Math.floor(index / paging.size) + 1
    if (paging.page !== page) { paging.setPage(page); return }
    sheet.revealCell(jump.id, jump.field)
    setJump(null)
  }, [jump, visible, paging.page, paging.size])
  useEffect(() => {
    if (!focusId) return
    const frame = requestAnimationFrame(() => document.querySelector(`[data-part-row=${JSON.stringify(focusId)}]`)?.scrollIntoView?.({ block: 'center' }))
    return () => cancelAnimationFrame(frame)
  }, [focusId, paging.page])

  return <>
    <PageHeading eyebrow={`PPC / PLAN / ${orderLabel(machineCode)}`} title="Operation planning" description="Build the in-house route step by step. Enter time per part as hours:minutes (for example 1:30); batch time follows the order quantity automatically." aside={<Link to="/ppc/machining" className={tw('button button-secondary')}><ArrowUpRight size={15} /> inhouse - receiving</Link>} />
    <section className="relative mb-5 overflow-hidden rounded-[22px] border border-line bg-surface px-5 py-5 shadow-[var(--shadow-panel)] max-[640px]:px-4" aria-label="Planning guide">
      <div className="pointer-events-none absolute -right-14 -top-24 size-64 rounded-full bg-accent-soft opacity-70 blur-3xl" aria-hidden="true" />
      <div className="relative flex flex-wrap items-center justify-between gap-5">
        <div className="max-w-[590px]"><span className="text-[10px] font-extrabold uppercase tracking-[.18em] text-accent">In-house route · 01—05</span><h2 className="mt-1.5 text-[19px] font-bold tracking-tight text-ink">One clear sequence for every part</h2><p className="mt-1.5 text-xs leading-5 text-muted">Choose operations in working order. Repeat an operation where needed. Enter time in one cell as hours:minutes.</p></div>
        <div className="flex shrink-0 items-center gap-1.5" aria-hidden="true">{Array.from({ length: 5 }, (_, index) => <span key={index} className="grid size-8 place-items-center rounded-full border border-accent/20 bg-accent-soft text-[11px] font-extrabold text-accent">{String(index + 1).padStart(2, '0')}</span>)}</div>
      </div>
    </section>
    <div className={tw('stat-grid')}>
      <StatCard icon={<Layers3 size={19} />} label="Unplanned" value={totals.unplanned} detail="No operation selected" tone="amber" />
      <StatCard icon={<Clock3 size={19} />} label="Needs estimate" value={totals.needs} detail="Sequence set, hours pending" tone="purple" />
      <StatCard icon={<CircleCheck size={19} />} label="Estimated" value={totals.estimated} detail="All selected steps timed" tone="green" />
      <StatCard icon={<ChartNoAxesCombined size={19} />} label="Known batch time" value={formatDuration(totals.known)} detail="Subtotal of entered estimates" tone="blue" />
    </div>
    <section className={tw('surface table-surface')} data-sheet-scope>
      <ListHeader title="Operation route sheet" count={all.length}
        tabs={<div className={tw('segmented')} role="tablist" aria-label="Planning status">{tabs.map((key) => <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>{key === 'all' ? 'All parts' : key}<span>{counts[key]}</span></button>)}</div>}
        search={<SearchBox value={search} onChange={setSearch} placeholder="Search part, assembly or operation" />}
        filters={selectedFilters}
        actions={<><SheetSaveActions sheet={sheet} /><button type="button" className={tw('button button-secondary toolbar-button')} aria-pressed={history} onClick={() => setHistory((open) => !open)}><History size={15} /> Sheet history</button></>}
        meta={<><SelectionHint sheet={sheet}><span><b>{visible.length}</b> of {all.length} in-house parts</span></SelectionHint>{lock && <StatusBadge tone={lock.held ? 'amber' : 'neutral'}>{lock.reason}</StatusBadge>}<span className="min-[900px]:hidden">Swipe across the sheet for operation slots</span><span className="hidden min-[900px]:inline">Double-click a cell to edit · Tab moves across the route</span></>}
      />
      <ScrollableTable>
        <table className={`${tw('data-table')} !min-w-[2220px]`} {...sheet.tableProps}>
          <thead><tr>
            <th rowSpan={2} className={tw('operation-pin-no sticky-head')}>Part no.</th>
            <th rowSpan={2} className={tw('mfg-pin-name-compact operation-mobile-name sticky-head')}>Part name</th>
            <th rowSpan={2}>Priority</th><th rowSpan={2} className={tw('number-col')}>Batch qty</th>
            {Array.from({ length: 5 }, (_, index) => <th key={index} colSpan={2} className="!border-b-0 !bg-accent-soft/50 text-center"><span className="mr-2 inline-grid size-5 place-items-center rounded-full bg-accent text-[10px] text-white">{index + 1}</span>Operation {index + 1}</th>)}
            <th rowSpan={2} className={tw('number-col')}>Part total</th><th rowSpan={2}>Plan status</th><th rowSpan={2} className={tw('action-col')}>Open</th>
          </tr><tr>{columns.map((column) => <SheetHeader key={column.key} sheet={sheet} column={column} label={column.kind === 'select' ? 'Operation' : 'Hr / part'} className={column.key.endsWith('.hours') ? 'number-col' : ''} />)}</tr></thead>
          <tbody>{groups.flatMap((group) => [
            <tr className={tw('assembly-group-row')} key={`assembly-${group.key}`}><td colSpan={17}><span className={tw('group-row-label')}><span className={tw('assembly-group-code')}>{assemblyLabel(machineCode, group.code)}</span><strong>{group.name}</strong><span>{group.parts.length} {group.parts.length === 1 ? 'part' : 'parts'}</span></span></td></tr>,
            ...group.parts.map((shown) => {
              const part = state.parts.find((saved) => saved.id === shown.id)!
              const active = sheet.candidateOf(part)
              const total = operationTotals(active)
              return <tr key={part.id} className={tw(`part-row ${part.id === focusId ? 'selected-row' : ''}`)} data-part-row={part.id}>
                <td className={tw('operation-pin-no sticky-body')}><span className={tw('part-code')}>{part.partNo}</span><small className="hidden max-[640px]:block truncate text-[10px] text-muted" title={part.partName}>{part.partName}</small></td>
                <td className={tw('mfg-pin-name-compact operation-mobile-name sticky-body')} title={part.partName}><strong className={tw('part-name')}>{part.partName}</strong><small className="block truncate text-[10px] text-muted">{part.material}</small></td>
                <td><PriorityBadge priority={partPriority(part)} /></td><td className={tw('number-col quantity-cell')}>{total.pieces}</td>
                {columns.map((column) => <SheetCell key={column.key} sheet={sheet} part={part} column={column} />)}
                <td className={tw('number-col')}><strong className="tabular-nums text-ink">{formatDuration(total.knownHours)}</strong>{total.missing > 0 && <small className="block text-[10px] font-semibold text-amber-ink">Known time · {total.missing} pending</small>}</td>
                <td><StatusBadge tone={total.status === 'Estimated' ? 'green' : total.status === 'Needs estimate' ? 'amber' : 'neutral'}>{total.status}</StatusBadge></td>
                <td className={tw('action-col')}><PartOpenButton part={part} /></td>
              </tr>
            }),
          ])}</tbody>
        </table>
        {!groups.length && <div className={tw('empty-table')}>{all.length ? <>No parts match. <button type="button" className={tw('text-link')} onClick={() => { setSearch(''); selectedFilters.clear(); setTab('all') }}>Show all</button></> : <>No in-house parts on this order. Route parts on <Link className={tw('text-link')} to="/ppc">Production planning</Link>.</>}</div>}
      </ScrollableTable>
      <Pagination {...paging} />
    </section>
    {history && <SheetHistoryPanel sheet="PPC" fields={isOperationField} onJump={(id, field) => { setSearch(''); selectedFilters.clear(); setTab('all'); setJump({ id, field: field.replace(/ machine$/, ' operation') }) }} onClose={() => setHistory(false)} />}
  </>
}
