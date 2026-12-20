import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronsDownUp, ChevronsUpDown, LayoutList, List, RefreshCw } from 'lucide-react'
import {
  boardSections, inspectQueue, inTab, istToday, machineSummaries, okProgress, QUALITY_TABS, sumSegments, TAB_LABEL,
  type MachineSummary, type QualityTab,
} from '../../domain/quality'
import type { QualityBoard, QualityBoardPart } from '../../domain/types'
import { getQualityBoard } from '../../lib/quality-api'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { ListHeader } from '../../shared/components/ListHeader'
import { Pagination, usePagination } from '../../shared/components/Pagination'
import { PageHeading, SearchBox } from '../../shared/components/ui'
import { useLiveQuery } from '../../shared/hooks/useLiveQuery'
import { tw } from '../../shared/styles/classes'
import { useAuth } from '../../state/auth'
import { InspectionDrawer } from './InspectionDrawer'
import { MachineSwitcher } from './MachineSwitcher'
import { assemblyKey, machineKey, QualitySheet } from './QualitySheet'
import { assemblyLabel } from '../../domain/orders'
import { batchFileLabel } from '../../domain/batches'
import { useQualityView, type Density } from './useQualityView'
import { usePickedBatch } from '../../shared/hooks/usePickedBatch'

const qualityFilterFields = (parts: readonly QualityBoardPart[]): FilterField<QualityBoardPart>[] => {
  const assemblies = new Map(parts.map((part) => [`${part.machineCode}:${part.assemblyCode}`, `${assemblyLabel(part.machineCode, part.assemblyCode)} · ${part.assemblyName}`]))
  return [
    { key: 'assembly', label: 'Assembly', values: (part) => `${part.machineCode}:${part.assemblyCode}`, format: (key) => assemblies.get(key) ?? key },
    { key: 'priority', label: 'Priority', values: (part) => part.priority, order: ['Urgent', 'High', 'Normal'] },
    { key: 'vendor', label: 'Vendor', values: (part) => part.vendorName ?? '' },
  ]
}
const matches = (part: QualityBoardPart, query: string) => !query
  || `${part.partNo} ${part.partName} ${assemblyLabel(part.machineCode, part.assemblyCode)} ${part.assemblyName} ${part.vendorName ?? ''} ${part.material}`.toLowerCase().includes(query)
const typing = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))

/** Queue tabs, one per piece-bar colour: the only way to narrow the sheet by status. Counts are parts in scope after search and filters. */
function QueueTabs({ tab, counts, onChange }: { tab: QualityTab; counts: Record<QualityTab, number>; onChange: (tab: QualityTab) => void }) {
  return <div className={tw('q-tabs')} role="tablist" aria-label="Inspection queues">{QUALITY_TABS.map((key) =>
    <button key={key} type="button" role="tab" aria-selected={tab === key} aria-controls="q-sheet" className={tw('qr-tab')} onClick={() => onChange(key)}>
      {key !== 'all' && <i className={tw(`q-dot q-seg-${key}`)} aria-hidden="true" />}{TAB_LABEL[key]}<span className={tw(`qr-tab-count ${counts[key] && key !== 'all' ? `q-tone-${key}` : 'qr-tone-none'}`)}>{counts[key]}</span>
    </button>)}
  </div>
}

function DensityToggle({ density, onChange }: { density: Density; onChange: (density: Density) => void }) {
  return <div className={tw('q-density')} role="group" aria-label="Row density">
    <button type="button" aria-pressed={density === 'comfortable'} onClick={() => onChange('comfortable')} title="Rows with part pictures"><LayoutList size={15} aria-hidden="true" />Comfortable</button>
    <button type="button" aria-pressed={density === 'compact'} onClick={() => onChange('compact')} title="Short rows without pictures"><List size={15} aria-hidden="true" />Compact</button>
  </div>
}

/**
 * Quality's inspection sheet across every active machine: a pipeline band, a machine rail and one sheet
 * grouped by machine and assembly. A row opens the inspection drawer, which walks the inspect queue.
 */
export function QualityPage() {
  const { has, profile } = useAuth()
  const [busy, setBusy] = useState(false)
  const board = useLiveQuery(getQualityBoard, { busy })
  const [view, setView] = useQualityView(profile?.user.id)
  // A batch picked on "View all batches" comes back here.
  usePickedBatch((code) => setView({ machine: code }))
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState<{ id: string; byNext: boolean } | null>(null)
  // Folds made while searching or filtering last until the search or filters change.
  const [narrowFolds, setNarrowFolds] = useState<Record<string, boolean>>({})
  const sheet = useRef<HTMLElement>(null)
  const data = board.data
  const parts = useMemo(() => data?.parts ?? [], [data])
  const machines = useMemo(() => data?.machines ?? [], [data])
  const machine = view.machine !== 'all' && data && !machines.some((item) => item.code === view.machine) ? 'all' : view.machine
  const scoped = useMemo(() => machine === 'all' ? parts : parts.filter((part) => part.machineCode === machine), [parts, machine])
  const query = search.trim().toLowerCase()
  const searched = useMemo(() => scoped.filter((part) => matches(part, query)), [scoped, query])
  const fields = useMemo(() => qualityFilterFields(scoped), [scoped])
  const filters = useListFilters(fields, searched)
  const tabBase = filters.apply(searched)
  const visible = tabBase.filter((part) => inTab(part, view.tab))
  const paging = usePagination(visible, `${machine}|${view.tab}|${search}|${JSON.stringify(filters.selected)}`)
  const narrowed = !!query || filters.active > 0 || view.tab !== 'all'
  const signature = `${query}|${JSON.stringify(filters.selected)}|${view.tab}|${machine}`
  useEffect(() => { setNarrowFolds({}) }, [signature])

  const summaries = useMemo(() => machineSummaries(machines, parts), [machines, parts])
  const allSummary: MachineSummary = { code: 'all', name: 'All orders', status: 'Active', parts: parts.length, toInspect: parts.filter((part) => part.status === 'To inspect').length, totals: sumSegments(parts), ...okProgress(parts) }
  // Matches per machine across every machine, so the machine list shows where the search hits.
  let machineMatches: Map<string, number> | undefined
  if (narrowed) {
    machineMatches = new Map()
    for (const part of filters.apply(parts.filter((item) => matches(item, query)))) if (inTab(part, view.tab)) machineMatches.set(part.machineCode, (machineMatches.get(part.machineCode) ?? 0) + 1)
  }

  const scopeMachines = machine === 'all' ? machines : machines.filter((item) => item.code === machine)
  const sections = boardSections(scopeMachines, paging.rows).filter((section) => section.parts.length)
  const counts = Object.fromEntries(QUALITY_TABS.map((key) => [key, tabBase.filter((part) => inTab(part, key)).length])) as Record<QualityTab, number>
  // An order on hold stays on the board read-only: its parts are out of the inspect queue until the Director resumes it.
  const held = new Map(machines.filter((item) => item.status === 'On hold').map((item) => [item.code, item.hold?.reason ?? '']))
  const workable = (list: readonly QualityBoardPart[]) => list.filter((part) => !held.has(part.machineCode))
  const queue = inspectQueue(workable(scoped), { machineCode: machine === 'all' ? undefined : machine })
  const selected = open ? parts.find((part) => part.id === open.id) : undefined
  const next = selected ? inspectQueue(workable(parts), { machineCode: selected.machineCode, exclude: selected.id })[0] : undefined
  const today = istToday()

  const isOpen = (key: string, hot: boolean) => narrowed ? narrowFolds[key] ?? true : view.expanded[key] ?? hot
  const toggle = (key: string, value: boolean) => narrowed
    ? setNarrowFolds((current) => ({ ...current, [key]: value }))
    : setView((current) => ({ expanded: { ...current.expanded, [key]: value } }))
  const groupKeys = sections.flatMap((section) => [...(machine === 'all' ? [machineKey(section.code)] : []), ...section.assemblies.map((assembly) => assemblyKey(assembly.key))])
  const foldAll = (value: boolean) => {
    const all = Object.fromEntries(groupKeys.map((key) => [key, value]))
    if (narrowed) setNarrowFolds((current) => ({ ...current, ...all }))
    else setView((current) => ({ expanded: { ...current.expanded, ...all } }))
  }
  const pickTab = (tab: QualityTab) => setView({ tab })

  const openPart = (id: string, byNext = false) => setOpen({ id, byNext })
  const closeDrawer = () => {
    const last = selected
    setOpen(null); setBusy(false)
    if (!last) return
    // Unfold the groups of the last part, then put focus back on its row.
    if (!narrowed) setView((current) => ({ expanded: { ...current.expanded, [machineKey(last.machineCode)]: true, [assemblyKey(`${last.machineCode}-${last.assemblyCode}`)]: true } }))
    requestAnimationFrame(() => sheet.current?.querySelector<HTMLElement>(`[data-open-part="${last.id}"]`)?.focus())
  }

  // "/" jumps to the sheet search from anywhere on the page.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || typing(event.target) || document.querySelector('[aria-modal="true"]')) return
      const input = sheet.current?.querySelector<HTMLInputElement>('input')
      if (input) { event.preventDefault(); input.focus() }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const heading = <PageHeading eyebrow="QUALITY / INSPECTION" title="Quality inspection" aside={data && <div className="flex flex-wrap items-center gap-2">
    <DensityToggle density={view.density} onChange={(density) => setView({ density })} />
    <button type="button" className={tw('button button-secondary q-touch')} disabled={board.loading} onClick={() => void board.refresh()} title={board.updatedAt ? `Updated ${board.updatedAt.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}` : undefined}>
      <RefreshCw size={15} aria-hidden="true" className={board.loading ? 'animate-spin motion-reduce:animate-none' : ''} />Refresh
    </button>
  </div>} />

  if (!data) return <>
    {heading}
    {board.error
      ? <section className={`${tw('surface')} p-8 text-center`}><p role="alert" className="text-body text-danger-ink">{board.error}</p><button type="button" className={`${tw('button button-secondary q-touch')} mt-4`} onClick={() => void board.refresh()}><RefreshCw size={15} aria-hidden="true" />Try again</button></section>
      : <div className="grid gap-4" role="status" aria-label="Loading quality board">
        <div className="h-18 animate-pulse rounded-2xl bg-surface-soft motion-reduce:animate-none" />
        <div className="h-96 animate-pulse rounded-2xl bg-surface-soft motion-reduce:animate-none" />
      </div>}
  </>

  return <>
    {heading}
    <PersistentMessage scope="quality-board-error" text={board.error} className={tw('inline-error')} />

    <MachineSwitcher all={allSummary} machines={summaries} selected={machine} matches={machineMatches} next={queue[0]} waiting={queue.length}
      onSelect={(code) => setView({ machine: code })} onStart={() => queue[0] && openPart(queue[0].id)} />
    <section ref={sheet} id="q-sheet" className={tw('surface table-surface q-sheet-card')} aria-label="Inspection sheet">
      <ListHeader
        title="Inspection sheet"
        count={scoped.length}
        download={{ name: `Quality inspection ${machine === 'all' ? 'all batches' : batchFileLabel(machines, machine)}`, prepareDownload: paging.prepareDownload, finishDownload: paging.finishDownload }}
        tabs={<QueueTabs tab={view.tab} counts={counts} onChange={pickTab} />}
        search={<SearchBox value={search} onChange={setSearch} placeholder="Search part no., name, assembly or vendor  ( / )" />}
        filters={filters}
        meta={<>
          {narrowed ? <span><b>{visible.length}</b> of {scoped.length} parts</span> : <span />}
          {groupKeys.length > 0 && <span className="inline-flex items-center gap-3">
            <button type="button" className={tw('text-link')} onClick={() => foldAll(true)}><ChevronsUpDown size={14} aria-hidden="true" className="mr-1 inline align-[-2px]" />Expand all</button>
            <button type="button" className={tw('text-link')} onClick={() => foldAll(false)}><ChevronsDownUp size={14} aria-hidden="true" className="mr-1 inline align-[-2px]" />Collapse all</button>
          </span>}
        </>}
      />
      {sections.length > 0 && <QualitySheet sections={sections} showMachines={machine === 'all'} density={view.density} openId={open?.id ?? null} today={today} isOpen={isOpen} onToggle={toggle} onOpen={(id) => openPart(id)} />}
      {!sections.length && <div className={tw('empty-table')}>{narrowed
        ? <>No parts match. <button type="button" className={tw('text-link')} onClick={() => { setSearch(''); filters.clear(); pickTab('all') }}>Clear search, filters and queue</button></>
        : machines.length ? 'No drawing-ready MFG parts on this machine yet.' : 'No active machines.'}</div>}
      <Pagination {...paging} />
    </section>

    {selected && <InspectionDrawer part={selected} arrivedByNext={open!.byNext} next={next} onNext={() => next && openPart(next.id, true)}
      defects={data.defects?.length ? data.defects : undefined} canInspect={has('quality:inspect') && !held.has(selected.machineCode)} hold={held.get(selected.machineCode)} onClose={closeDrawer} onBusy={setBusy} onStale={() => void board.refresh()}
      onSaved={(part) => board.replace((current: QualityBoard) => ({ ...current, parts: current.parts.map((item) => item.id === part.id ? part : item) }))} />}
  </>
}
