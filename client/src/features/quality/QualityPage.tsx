import { useMemo, useState } from 'react'
import { BadgeCheck, Lock, RefreshCw, ScanSearch, ShieldX, Wrench } from 'lucide-react'
import { boardSections, isLocked, okProgress, QUALITY_STATUSES, qualityKpis, SEGMENT_LABEL, type MachineSection, type SegmentKey } from '../../domain/quality'
import type { QualityBoard, QualityBoardPart } from '../../domain/types'
import { getQualityBoard } from '../../lib/quality-api'
import { useListFilters, type FilterField } from '../../shared/components/Filters'
import { ListHeader } from '../../shared/components/ListHeader'
import { PageHeading, SearchBox, StatCard } from '../../shared/components/ui'
import { useLiveQuery } from '../../shared/hooks/useLiveQuery'
import { tw } from '../../shared/styles/classes'
import { useAuth } from '../../state/auth'
import { InspectionDrawer } from './InspectionDrawer'
import { OkRing, QualityAssemblyCard } from './QualityAssemblyCard'

const LEGEND: SegmentKey[] = ['ok', 'awaiting', 'rework', 'reject', 'pending']

const qualityFilterFields = (board: QualityBoard | null): FilterField<QualityBoardPart>[] => {
  const machineNames = new Map(board?.machines.map((machine) => [machine.code, machine.name]))
  const assemblyNames = new Map(board?.parts.map((part) => [`${part.machineCode}-${part.assemblyCode}`, part.assemblyName]))
  return [
    { key: 'machine', label: 'Machine', values: (part) => part.machineCode, format: (code) => machineNames.has(code) ? `${code} · ${machineNames.get(code)}` : code },
    { key: 'assembly', label: 'Assembly', values: (part) => `${part.machineCode}-${part.assemblyCode}`, format: (key) => assemblyNames.has(key) ? `${key} · ${assemblyNames.get(key)}` : key },
    { key: 'status', label: 'Status', values: (part) => part.status, order: QUALITY_STATUSES },
    { key: 'priority', label: 'Priority', values: (part) => part.priority, order: ['Urgent', 'High', 'Normal'] },
  ]
}
const matches = (part: QualityBoardPart, query: string) => !query
  || `${part.partNo} ${part.partName} ${part.machineCode}-${part.assemblyCode} ${part.assemblyName} ${part.vendorName ?? ''} ${part.material}`.toLowerCase().includes(query)

/** One active machine: a bold band with its OK ring and counts, then its assembly cards. */
function MachineBoard({ section, isOpen, onToggle, onOpenPart }: { section: MachineSection; isOpen: (key: string, hot: boolean) => boolean; onToggle: (key: string, open: boolean) => void; onOpenPart: (partId: string) => void }) {
  const progress = okProgress(section.parts)
  const toInspect = section.parts.filter((part) => part.status === 'To inspect').length
  const locked = section.parts.filter(isLocked).length
  return <section className={tw('q-machine')} aria-labelledby={`q-machine-${section.code}`}>
    <header className={tw('q-machine-band')}>
      <span className={tw('q-band-mark')}>{section.code}</span>
      <div className={tw('q-band-title')}><small>MACHINE</small><h2 id={`q-machine-${section.code}`}>{section.name}</h2></div>
      <div className={tw('q-band-chips')}>
        <span className={tw('q-band-chip')}><b>{section.parts.length}</b>{section.parts.length === 1 ? 'part' : 'parts'}</span>
        <span className={tw('q-band-chip')}><b>{section.assemblies.length}</b>{section.assemblies.length === 1 ? 'assembly' : 'assemblies'}</span>
        {toInspect > 0 && <span className={tw('q-band-hot')}><ScanSearch size={13} aria-hidden="true" /><b>{toInspect}</b>to inspect</span>}
        {locked > 0 && <span className={tw('q-band-chip')}><Lock size={12} aria-hidden="true" /><b>{locked}</b>locked</span>}
      </div>
      <OkRing ok={progress.ok} total={progress.required} tone="band" />
    </header>
    {section.assemblies.length
      ? <div className={tw('q-assemblies')}>{section.assemblies.map((assembly) => {
        const open = isOpen(assembly.key, assembly.parts.some((part) => part.status === 'To inspect'))
        return <QualityAssemblyCard key={assembly.key} assembly={assembly} open={open} onToggle={() => onToggle(assembly.key, !open)} onOpenPart={onOpenPart} />
      })}</div>
      : <p className={tw('q-empty')}>No drawing-ready MFG parts on this machine yet.</p>}
  </section>
}

/**
 * Quality's inspection board across every active machine: KPIs, then machines, assemblies and part
 * tiles. A tile opens the inspection drawer; delivered lots get their OK / Rework / Reject verdict there.
 */
export function QualityPage() {
  const { has } = useAuth()
  const [busy, setBusy] = useState(false)
  const board = useLiveQuery(getQualityBoard, { busy })
  const [search, setSearch] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const data = board.data
  const parts = useMemo(() => data?.parts ?? [], [data])
  const fields = useMemo(() => qualityFilterFields(data), [data])
  const query = search.trim().toLowerCase()
  const searched = useMemo(() => parts.filter((part) => matches(part, query)), [parts, query])
  const filters = useListFilters(fields, searched)
  const visible = filters.apply(searched)
  const narrowed = !!query || filters.active > 0
  const sections = boardSections(data?.machines ?? [], visible).filter((section) => !narrowed || section.parts.length)
  const kpis = qualityKpis(parts)
  const required = okProgress(parts).required
  const selected = parts.find((part) => part.id === openId)
  // Assemblies with work waiting open by default, and every match opens while searching or filtering.
  const isOpen = (key: string, hot: boolean) => expanded[key] ?? (narrowed || hot)
  const closeDrawer = () => { setOpenId(null); setBusy(false) }

  const heading = <PageHeading eyebrow="QUALITY / INSPECTION" title="Quality inspection" aside={data && <button type="button" className={tw('button button-secondary q-touch')} disabled={board.loading} onClick={() => void board.refresh()} title={board.updatedAt ? `Updated ${board.updatedAt.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}` : undefined}>
    <RefreshCw size={15} aria-hidden="true" className={board.loading ? 'animate-spin motion-reduce:animate-none' : ''} />Refresh
  </button>} />

  if (!data) return <>
    {heading}
    {board.error
      ? <section className={`${tw('surface')} p-8 text-center`}><p role="alert" className="text-sm text-danger-ink">{board.error}</p><button type="button" className={`${tw('button button-secondary q-touch')} mt-4`} onClick={() => void board.refresh()}><RefreshCw size={15} aria-hidden="true" />Try again</button></section>
      : <div className="grid gap-4" role="status" aria-label="Loading quality board">
        <div className={tw('q-kpis')}>{Array.from({ length: 5 }, (_, index) => <div key={index} className="h-[143px] animate-pulse rounded-2xl bg-surface-soft motion-reduce:animate-none" />)}</div>
        <div className="h-48 animate-pulse rounded-3xl bg-surface-soft motion-reduce:animate-none" />
      </div>}
  </>

  return <>
    {heading}
    <div className={tw('q-kpis')}>
      <StatCard icon={<ScanSearch size={19} />} label="To inspect" value={kpis.toInspect} detail="Parts with a lot waiting" tone="blue" animatedPending />
      <StatCard icon={<BadgeCheck size={19} />} label="Approved pieces" value={kpis.approved} detail={`Of ${required} required`} tone="green" />
      <StatCard icon={<Wrench size={19} />} label="Rework pieces" value={kpis.rework} detail="With PPC or at the vendor" tone="amber" />
      <StatCard icon={<ShieldX size={19} />} label="Reject pieces" value={kpis.reject} detail="With PPC or re-ordered" tone="red" />
      <StatCard icon={<Lock size={19} />} label="Locked parts" value={kpis.locked} detail="Not delivered yet" tone="purple" />
    </div>

    <section className={tw('surface q-list')}>
      <ListHeader
        title="Inspection board"
        count={parts.length}
        search={<SearchBox value={search} onChange={setSearch} placeholder="Search part no., name, assembly or vendor" />}
        filters={filters}
        meta={<>
          <span><b>{visible.length}</b> of {parts.length} parts · {sections.length} {sections.length === 1 ? 'machine' : 'machines'}</span>
          <ul className={tw('q-legend')} aria-label="Piece colours">{LEGEND.map((key) => <li key={key}><i className={tw(`q-dot q-seg-${key}`)} aria-hidden="true" />{SEGMENT_LABEL[key]}</li>)}</ul>
        </>}
      />
    </section>
    {board.error && <p role="alert" className={tw('inline-error')}>{board.error}</p>}

    {sections.map((section) => <MachineBoard key={section.code} section={section} isOpen={isOpen} onOpenPart={setOpenId}
      onToggle={(key, open) => setExpanded((current) => ({ ...current, [key]: open }))} />)}
    {!sections.length && <div className={`${tw('surface')} ${tw('empty-table')}`}>{narrowed
      ? <>No parts match. <button type="button" className={tw('text-link')} onClick={() => { setSearch(''); filters.clear() }}>Clear filters</button></>
      : 'No active machines.'}</div>}

    {selected && <InspectionDrawer key={selected.id} part={selected} defects={data.defects?.length ? data.defects : undefined} canInspect={has('quality:inspect')} onClose={closeDrawer} onBusy={setBusy} onStale={() => void board.refresh()}
      onSaved={(part) => board.replace((current) => ({ ...current, parts: current.parts.map((item) => item.id === part.id ? part : item) }))} />}
  </>
}
