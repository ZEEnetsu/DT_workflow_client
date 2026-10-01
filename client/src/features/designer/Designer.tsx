import { tw } from '../../shared/styles/classes'
import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, FileCheck2, FilePlus2, History, Layers3, Pencil, UploadCloud, X } from 'lucide-react'
import { demoUsers } from '../../data/demo'
import { selectDesignerParts, type ListView } from './designer-list'
import { groupPartsByAssembly } from '../../domain/grouping'
import { InlineFileCell } from './InlineFileCell'
import { designerColumns, priorities, stdColumns } from './columns'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { SelectionHint, SheetCell, SheetFooter, SheetHeader } from '../../shared/sheet/SheetParts'
import { SheetHistoryPanel } from '../../shared/sheet/SheetHistory'
import { useSheet } from '../../shared/sheet/useSheet'
import { useDemo } from '../../state/store'
import type { Part, Priority } from '../../domain/types'
import { DemoHint, PageHeading, PartHistory, SearchBox, StatCard } from '../../shared/components/ui'

type Panel = { kind: 'part'; id: string } | { kind: 'history' } | null

export function DesignerPage() {
  const { state, importDemoList } = useDemo()
  const [kind, setKind] = useState<ListView>('MFG')
  const [search, setSearch] = useState('')
  const [priority, setPriority] = useState<Priority | 'All priorities'>('All priorities')
  const [panel, setPanel] = useState<Panel>(null)
  const uploadInput = useRef<HTMLInputElement>(null)
  const machineCode = state.selectedMachineCode
  const { list, visible } = selectDesignerParts(state.parts, machineCode, kind, search, priority)
  const selectedId = panel?.kind === 'part' ? panel.id : null
  const selected = state.parts.find((part) => part.id === selectedId && part.machineCode === machineCode)
  const mfg = state.parts.filter((part) => part.machineCode === machineCode && part.kind === 'MFG')
  const groups = groupPartsByAssembly(visible)
  const columns = kind === 'STD' ? stdColumns : designerColumns
  const sheet = useSheet({ sheet: 'Designer', user: demoUsers.designer, rows: groups.flatMap((group) => group.parts), columns, allColumns: designerColumns })
  const [partNoColumn, ...dataColumns] = columns
  const toggleRow = (id: string) => setPanel(selectedId === id ? null : { kind: 'part', id })
  useEffect(() => setPanel(null), [machineCode])
  useEffect(() => {
    if (!panel) return
    const frame = requestAnimationFrame(() => document.querySelector('[data-row-editor]')?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
    return () => cancelAnimationFrame(frame)
  }, [panel])

  const jumpToCell = (partId: string, field: string) => {
    const part = state.parts.find((item) => item.id === partId)
    if (!part) return
    if (kind !== 'MERGED' && part.kind !== kind) setKind(part.kind)
    setSearch('')
    setPriority('All priorities')
    sheet.revealCell(partId, field)
  }

  return <>
    <PageHeading eyebrow={`ENGINEERING / ${machineCode}`} title="Design control" description="Manage source lists by assembly, correct part details, and attach drawings for PPC." />
    <div className={tw("stat-grid")}>
      <StatCard icon={<Layers3 size={19} />} label="MFG parts" value={mfg.length} detail="Manufacturing list" />
      <StatCard icon={<FileCheck2 size={19} />} label="Drawings attached" value={mfg.filter((part) => !!part.drawing).length} detail="Available to PPC" tone="green" />
      <StatCard icon={<FilePlus2 size={19} />} label="Pending drawings" value={mfg.filter((part) => !part.drawing).length} detail="Designer action needed" tone="amber" animatedPending />
      <StatCard icon={<CheckCircle2 size={19} />} label="STD parts" value={state.parts.filter((part) => part.machineCode === machineCode && part.kind === 'STD').length} detail="Standard items list" tone="purple" />
    </div>

    <section className={tw("surface table-surface")}>
      <div className={tw("surface-topline")}><div><span className={tw("section-kicker")}>PART REGISTER / {machineCode}</span><h2>Design lists</h2><p>Parts are grouped by assembly. Edit cells in place and save them together; overwriting a saved value asks for a reason.</p></div></div>
      <div className={tw("list-toolbar")}>
        <div className={tw("segmented")} role="tablist" aria-label="Design lists">
          {(['MFG', 'STD', 'MERGED'] as const).map((item) => <button key={item} type="button" role="tab" aria-selected={kind === item} onClick={() => setKind(item)}>{item === 'MERGED' ? 'Merged list' : `${item} list`} <span>{state.parts.filter((part) => part.machineCode === machineCode && (item === 'MERGED' || part.kind === item)).length}</span></button>)}
        </div>
        <div className={tw("toolbar-right")}>
          <SearchBox value={search} onChange={setSearch} />
          <select className={tw("toolbar-select")} aria-label="Filter by priority" value={priority} onChange={(event) => setPriority(event.target.value as Priority | 'All priorities')}><option>All priorities</option>{priorities.map((item) => <option key={item}>{item}</option>)}</select>
          <button className={tw("button button-secondary toolbar-button")} type="button" aria-pressed={panel?.kind === 'history'} onClick={() => setPanel(panel?.kind === 'history' ? null : { kind: 'history' })}><History size={16} /> Sheet history</button>
          {kind !== 'MERGED' && <button className={tw("button button-primary toolbar-button")} type="button" onClick={() => uploadInput.current?.click()}><UploadCloud size={16} /> Upload {kind} list</button>}
          {kind !== 'MERGED' && <input ref={uploadInput} className={tw("sr-only")} type="file" accept=".xlsx" aria-label={`Select ${kind} Excel list`} onChange={(event) => {
            const file = event.target.files?.[0]
            if (file) importDemoList(kind, file.name, demoUsers.designer)
            event.target.value = ''
          }} />}
        </div>
      </div>
      <div className={tw("list-meta")}><SelectionHint sheet={sheet}><span><b>{visible.length}</b> of {list.length} rows across {groups.length} assemblies</span></SelectionHint>{kind === 'MERGED' ? <span className={tw("source-files")}>MFG source: <b>{state.importedFiles[machineCode]?.MFG ?? 'Not selected'}</b> · STD source: <b>{state.importedFiles[machineCode]?.STD ?? 'Not selected'}</b></span> : <span>Source file: <b>{state.importedFiles[machineCode]?.[kind] ?? 'Not selected'}</b></span>}</div>
      <ScrollableTable>
        <table className={tw(`data-table designer-table ${kind === 'MERGED' ? 'designer-table-merged' : kind === 'STD' ? 'designer-table-std' : ''}`)} {...sheet.tableProps}>
          <thead><tr><SheetHeader sheet={sheet} column={partNoColumn} className="sticky-col sticky-head" />{kind === 'MERGED' && <th>Type</th>}{dataColumns.map((column) => <SheetHeader key={column.key} sheet={sheet} column={column} />)}<th className={tw("action-col")}>Action</th></tr></thead>
          <tbody>{groups.flatMap((group) => [<tr className={tw("assembly-group-row")} key={`assembly-${group.key}`}><td colSpan={kind === 'MERGED' ? 13 : kind === 'MFG' ? 12 : 7}><span className={tw("assembly-group-code")}>{machineCode}-{group.code}</span><strong>{group.name}</strong><span>{group.parts.length} {group.parts.length === 1 ? 'part' : 'parts'}</span></td></tr>, ...group.parts.map((part) => <tr className={tw(`part-row ${selectedId === part.id ? 'selected-row' : ''}`)} data-selected={selectedId === part.id ? 'true' : 'false'} key={part.id}>
            <SheetCell sheet={sheet} part={part} column={partNoColumn} className="sticky-col sticky-body" suffix={<RowButton part={part} open={selectedId === part.id} onToggle={toggleRow} mobile />} />
            {kind === 'MERGED' && <td><span className={tw(`type-badge type-${part.kind.toLowerCase()}`)}>{part.kind}</span></td>}
            {dataColumns.map((column) => <SheetCell key={column.key} sheet={sheet} part={part} column={column}>
              {column.fileType && <InlineFileCell part={part} type={column.fileType} pending={fileValue(sheet.pendingValue(part.id, column.key))} onPick={(file) => sheet.setCell(part.id, column.key, file)} />}
            </SheetCell>)}
            <td className={tw("action-col")}><RowButton part={part} open={selectedId === part.id} onToggle={toggleRow} /></td>
          </tr>)])}</tbody>
        </table>
        {!visible.length && <div className={tw("empty-table")}>No parts match this search. Clear the filters to see the list again.</div>}
      </ScrollableTable>
      <SheetFooter sheet={sheet}>
        <div className={tw("surface-foot")}><DemoHint>Click or drag to select cells, click a header for the whole column, double-click to edit every selected cell · Ctrl+V pastes from Excel · Ctrl+Z undoes. Excel import adds three sample rows.</DemoHint><span>Scroll sideways to see every column →</span></div>
      </SheetFooter>
    </section>
    {panel?.kind === 'history' && <SheetHistoryPanel sheet="Designer" onJump={jumpToCell} onClose={() => setPanel(null)} />}
    {selected && <PartPanel key={selected.id} part={selected} onClose={() => setPanel(null)} />}
  </>
}

const fileValue = (value: unknown) => value instanceof File ? value : undefined

function RowButton({ part, open, onToggle, mobile = false }: { part: Part; open: boolean; onToggle: (id: string) => void; mobile?: boolean }) {
  return <button className={tw(mobile ? 'mobile-row-action' : 'table-action')} type="button" aria-label={`${open ? 'Close' : 'Open'} ${part.partNo} row`} title={open ? 'Close part history' : 'Open part history'} aria-expanded={open} onMouseDown={(event) => event.stopPropagation()} onClick={() => onToggle(part.id)}>{open ? <X size={mobile ? 14 : 15} /> : <Pencil size={mobile ? 14 : 15} />}</button>
}

function PartPanel({ part, onClose }: { part: Part; onClose: () => void }) {
  const { state } = useDemo()
  return <section className={tw("surface editor-surface")} data-row-editor aria-label={`Part ${part.partNo}`}>
    <div className={tw("editor-header")}><div><div className={tw("section-kicker")}>DESIGNER / PART HISTORY</div><h2>{part.partNo} <span>· {part.partName}</span></h2><p>{part.assemblyName} · {part.quantity} required · {part.material}. Edit values directly in the sheet; every saved change is listed here.</p></div><button className={tw("icon-button")} type="button" onClick={onClose} aria-label="Close part history"><X size={18} /></button></div>
    <PartHistory state={state} part={part} />
  </section>
}
